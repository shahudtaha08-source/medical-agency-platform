import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  NotificationEventType,
  NotificationReferenceType,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  Role,
} from "@prisma/client";
import type { Decimal } from "@prisma/client/runtime/library";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { businessDayRange } from "../common/date/business-day";
import { toPaise } from "./money";
import { verifyPaymentSignature, verifyWebhookSignature } from "./razorpay/razorpay-signature";
import { RazorpayGateway, type RazorpayRefund } from "./razorpay/razorpay.gateway";
import { VerifyPaymentDto } from "./dto/verify-payment.dto";
import { QueryPaymentsDto } from "./dto/query-payments.dto";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * Payments service — Razorpay payment gateway integration (Phase 4.2),
 * built on the Phase 4.1 payment-intent foundation.
 *
 * The Phase 4.1 contract is preserved and extended:
 *   - AMOUNT AUTHORITY: the amount is the authoritative Payment.amount
 *     (derived once from Order.subtotal). Razorpay is charged in paise via
 *     integer Decimal math (money.ts) — never floating point, never client
 *     supplied. The checkout callback and webhooks are re-checked against
 *     this same server-side amount.
 *   - IDEMPOTENCY: order → one Payment (@unique orderId). Re-initiating
 *     returns the same single record AND the same single Razorpay order
 *     (provider_order_id) — a duplicate Razorpay order is never created for
 *     the same logical attempt (attachRazorpayOrder serializes initiation on
 *     a `SELECT ... FOR UPDATE` order-row lock, the same lock the cancellation
 *     path takes).
 *   - CONCURRENCY (exactly-once external order): only ONE caller may reach
 *     Razorpay's create-order. Concurrent initiations for the same order
 *     block on the held order row; the first to win attaches and commits, the
 *     losers re-read and REUSE the same provider_order_id. The deterministic
 *     receipt `ORDER-<orderId>` is additionally Razorpay's own idempotency
 *     key, so even a crash between create-order and the DB commit self-heals
 *     on retry (the gateway recovers the pre-existing order instead of
 *     creating a second). The only residual race is an external order created
 *     and then never committed nor reused because the process died mid-attach
 *     — a harmless, dashboard-reconcilable orphan (orders carry no money until
 *     a captured payment references a persisted provider_order_id).
 *   - ELIGIBILITY: an order must be PENDING. CANCELLED / COMPLETED / past-
 *     PENDING orders → 409. A payment already SUCCEEDED (or REFUNDED) → 409
 *     "already paid" — already-paid orders are never re-charged. A CANCELLED
 *     payment cannot be re-initiated (it only becomes CANCELLED by order
 *     cancellation, which also makes the order uncancellable).
 *   - STATUS: the client can never set a payment status. SUCCEEDED is set
 *     ONLY after the Razorpay signature is cryptographically verified
 *     (verifyPaymentSignature, constant-time) AND the referenced Razorpay
 *     order is this payment's order. Webhook SUCCEEDED additionally requires
 *     the captured amount to equal the authoritative amount.
 *   - NO FABRICATION: providerPaymentId is stored only from a verified
 *     Razorpay payment; nothing is ever invented. providerPaymentId stays
 *     null after a genuine capture until server verification stores it.
 *   - ORDER/INVENTORY/REFUND: this module never touches inventory and never
 *     changes an order's status. Deduction happened once at order creation;
 *     cancellation/restoration belongs to OrdersService. A SUCCEEDED payment
 *     on a cancelled order is deliberately left for a future refund phase —
 *     never fabricated here.
 *
 * RAZORPAY CHECKOUT RESPONSE: only these are exposed to the frontend —
 *   keyId, Razorpay order id, amount (paise), currency. The checker needs
 *   only the key_id (it is a public checkout credential). The secret lives
 *   exclusively in ConfigService / RazorpayGateway and is NEVER serialized.
 */

/** Resolved order — the minimal rows the payment paths need. */
export type PaymentOrderRow = {
  id: number;
  userId: number;
  status: OrderStatus;
  subtotal: Decimal;
};

/** Customer-safe checkout payload (server-derived only). */
export type CheckoutInfo = {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
};

/** Customer-safe payment response. `checkout` is null when the payment is
 *  not payable (no attached Razorpay order / terminal status). The refund
 *  reconciliation fields are added (Phase 5.8) so staff/admin can reconcile a
 *  refunded payment against the provider: providerRefundId / refundedAt /
 *  refundAmount / refundCurrency. They are NULL for any non-refunded payment
 *  and contain no credentials or signatures. */
export type PaymentResponse = {
  paymentId: number;
  orderId: number;
  amount: string;
  currency: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  providerRefundId: string | null;
  refundedAt: Date | null;
  refundAmount: string | null;
  refundCurrency: string | null;
  createdAt: Date;
  updatedAt: Date;
  checkout: CheckoutInfo | null;
};

type PaymentRow = {
  id: number;
  orderId: number;
  amount: Decimal;
  currency: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  providerRefundId: string | null;
  refundedAt: Date | null;
  refundAmount: Decimal | null;
  refundCurrency: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const OTHER_ACTIVE_STATUSES = new Set<OrderStatus>([
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
  OrderStatus.READY,
]);

/** Statuses for which the Razorpay order is reusable for a retry. */
const PAYABLE_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.PENDING,
  PaymentStatus.PROCESSING,
  PaymentStatus.FAILED,
]);

/** Statuses that can still transition to SUCCEEDED (neither terminal nor reset). */
const TRANSITIONABLE_TO_SUCCEEDED = new Set<PaymentStatus>([
  PaymentStatus.PENDING,
  PaymentStatus.PROCESSING,
  PaymentStatus.FAILED,
]);

function formatPayment(payment: PaymentRow): Omit<PaymentResponse, "checkout"> {
  return {
    paymentId: payment.id,
    orderId: payment.orderId,
    amount: payment.amount.toFixed(2),
    currency: payment.currency,
    status: payment.status,
    provider: payment.provider,
    providerPaymentId: payment.providerPaymentId,
    providerOrderId: payment.providerOrderId,
    providerRefundId: payment.providerRefundId ?? null,
    refundedAt: payment.refundedAt ?? null,
    refundAmount: payment.refundAmount ? payment.refundAmount.toFixed(2) : null,
    refundCurrency: payment.refundCurrency ?? null,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | undefined)?.code === "P2002";
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly razorpayGateway: RazorpayGateway,
    // Opt-in, non-blocking. @Optional() keeps existing unit tests green.
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * POST /api/orders/:id/payment — create (or idempotently return) the single
   * payable payment intent for the authenticated customer's own order and make
   * sure a real Razorpay order exists for it.
   */
  async initiate(orderId: number, user: AuthenticatedUser): Promise<PaymentResponse> {
    const order = await this.resolveOwnedOrder(orderId, user);
    this.assertPayableOrder(orderId, order.status);

    const amountPaise = this.amountPaiseOrThrow(order.subtotal);

    // Idempotent short-circuit: one logical payment per order, forever.
    let payment = await this.prisma.payment.findUnique({ where: { orderId } });
    if (payment) {
      this.assertReinitiable(orderId, payment);
      if (!payment.providerOrderId) {
        payment = await this.attachRazorpayOrder(payment, amountPaise);
      }
      return this.withCheckout(payment);
    }

    // Amount is derived from the authoritative order row — never from the
    // request. Two phases keep the idempotency honest: create the PENDING
    // payment row (Phase 4.1 semantics), then attach ONE Razorpay order.
    try {
      const created = await this.prisma.payment.create({
        data: {
          orderId,
          amount: order.subtotal,
          currency: "INR",
          status: PaymentStatus.PENDING,
          provider: PaymentProvider.MANUAL,
        },
      });
      return this.withCheckout(await this.attachRazorpayOrder(created, amountPaise));
    } catch (err) {
      // Racing double-create: the unique constraint (orderId) guarantees at
      // most one row; the loser re-fetches the winner's record instead of
      // failing or fabricating a second payment.
      if (isUniqueViolation(err)) {
        const winner = await this.prisma.payment.findUnique({ where: { orderId } });
        if (!winner) {
          throw err;
        }
        this.assertReinitiable(orderId, winner);
        const final = winner.providerOrderId
          ? winner
          : await this.attachRazorpayOrder(winner, amountPaise);
        return this.withCheckout(final);
      }
      throw err;
    }
  }

  /**
   * GET /api/orders/:id/payment — read the order's payment record.
   *
   * CUSTOMER: own order only. STAFF/ADMIN: any existing order's payment.
   * An order with no payment yet is a plain 404 (never fabricated).
   */
  async findForOrder(orderId: number, user: AuthenticatedUser): Promise<PaymentResponse> {
    const order = await this.resolveOwnedOrder(orderId, user);
    const payment = await this.prisma.payment.findUnique({ where: { orderId: order.id } });
    if (!payment) {
      throw new NotFoundException("No payment has been initiated for this order");
    }
    return this.withCheckout(payment);
  }

  /**
   * GET /api/payments — the STAFF/ADMIN payment/refund reconciliation register
   * (Phase 5.11).
   *
   * Server-side paginated list of the stored payments with safe filters
   * (status, provider, order id, payment id, creation-date range) applied
   * purely as Prisma `where` conditions over stored columns. Rows are exactly
   * the customer-safe `formatPayment` shape (which includes the Phase 5.8
   * refund reconciliation metadata) but WITHOUT any checkout info — no
   * public key id, Razorpay order id, or amount is ever used as a lookup or
   * exposed beyond the already-safe surface. No credentials/signatures exist
   * on a Payment row.
   */
  async findAllRegister(query: QueryPaymentsDto) {
    const {
      page = 1,
      pageSize = 20,
      status,
      provider,
      orderId,
      paymentId,
      fromDate,
      toDate,
    } = query;

    const where: Prisma.PaymentWhereInput = {};
    if (status) where.status = status;
    if (provider) where.provider = provider;
    if (orderId) where.orderId = orderId;
    if (paymentId) where.id = paymentId;
    if (fromDate || toDate) {
      const dateRange = businessDayRange(fromDate, toDate);
      if (dateRange) where.createdAt = dateRange;
    }

    const [total, rows] = await Promise.all([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const data = rows.map((row) => formatPayment(row as PaymentRow));
    const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
    return { data, meta: { page, pageSize, total, totalPages } };
  }

  /**
   * POST /api/orders/:id/payment/verify — server-side verification of the
   * Razorpay Checkout callback (STEP 8).
   *
   * NEVER trust the "success" the checkout reports. Only after the HMAC
   * signature over {order_id | payment_id} verifies (with our key secret,
   * constant-time) AND the order id is THIS payment's Razorpay order do we
   * mark the payment SUCCEEDED and store the real Razorpay payment id.
   * On failure: 400, no mutation anywhere (no inventory, no status, no fake
   * success).
   */
  async verify(orderId: number, user: AuthenticatedUser, dto: VerifyPaymentDto): Promise<PaymentResponse> {
    const order = await this.resolveOwnedOrder(orderId, user);
    const payment = await this.prisma.payment.findUnique({ where: { orderId: order.id } });
    if (!payment) {
      throw new NotFoundException("No payment has been initiated for this order");
    }

    // 1. Cryptographic verification FIRST — nothing is read-mutated before it
    //    passes; a client cannot produce a valid signature without the secret.
    const signatureOk = verifyPaymentSignature({
      orderId: dto.razorpayOrderId,
      paymentId: dto.razorpayPaymentId,
      signature: dto.razorpaySignature,
      keySecret: this.configService.get<string>("razorpay.keySecret", ""),
    });
    if (!signatureOk) {
      throw new BadRequestException("Payment signature verification failed");
    }

    // 2. The verified order must be THIS payment's Razorpay order — a valid
    //    signature for some other order is not a payment for this one.
    if (payment.providerOrderId !== dto.razorpayOrderId) {
      throw new BadRequestException("Payment signature verification failed");
    }

    // 3. Transition guards.
    if (payment.status === PaymentStatus.SUCCEEDED) {
      // Idempotent replay of the SAME verified success is a no-op success;
      // a different payment id means the order is already paid for good.
      if (payment.providerPaymentId === dto.razorpayPaymentId) {
        return this.withCheckout(payment);
      }
      throw new ConflictException(`Order #${orderId} has already been paid`);
    }
    if (payment.status === PaymentStatus.REFUNDED) {
      throw new ConflictException(`Order #${orderId} has been refunded`);
    }
    if (payment.status === PaymentStatus.CANCELLED) {
      throw new ConflictException("The payment for this order is cancelled");
    }

    // 4. Conditional single-statement transition (idempotent under a racing
    //    webhook / duplicate request).
    const updated = await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        status: { in: [...TRANSITIONABLE_TO_SUCCEEDED] },
      },
      data: {
        status: PaymentStatus.SUCCEEDED,
        provider: PaymentProvider.RAZORPAY,
        providerPaymentId: dto.razorpayPaymentId,
      },
    });
    if (updated.count === 0) {
      const current = await this.prisma.payment.findUnique({ where: { id: payment.id } });
      if (current && current.status === PaymentStatus.SUCCEEDED) {
        return this.withCheckout(current); // a concurrent verifier/webhook won
      }
      throw new ConflictException(
        "The payment state changed while verifying. Refresh and try again.",
      );
    }

    const fresh = await this.prisma.payment.findUnique({ where: { id: payment.id } });
    if (!fresh) {
      throw new NotFoundException("Payment not found");
    }

    // Fire-and-forget customer notice. AFTER the SUCCEEDED write committed —
    // never inside it, never blocking verification, never rolling it back.
    this.notifications?.notifyReferenceSafely(
      NotificationReferenceType.ORDER,
      fresh.orderId,
      NotificationEventType.PAYMENT_SUCCESSFUL,
    );

    return this.withCheckout(fresh);
  }

  /**
   * POST /api/orders/:id/payment/refund — STAFF/ADMIN FULL refund (Phase 4.3).
   *
   * Refunds are a staff/admin operation: the endpoint is RolesGuard-gated to
   * STAFF + ADMIN, so this method itself never sees a CUSTOMER caller (that
   * would be a 403 upstream). Ownership/access reuses resolveOwnedOrder:
   * a nonexistent order is the same 404 as everywhere else.
   *
   * FULL REFUND ONLY: the amount is always Payment.amount converted to paise
   * (authoritative, historical, server-side) — unordered, un-cart-ed, never
   * client-supplied. The body is an empty contract (RefundPaymentDto).
   *
   * CONCURRENCY — exactly one external refund per logical operation with the
   * SAME one-transaction pattern as attachRazorpayOrder (Phase 4.2A):
   *   interactive $transaction + `SELECT id FROM orders WHERE id = ? FOR
   *   UPDATE` on the ORDER row (the project's standard serialization seam,
   *   shared with cancellation). Only the lock holder reaches the provider
   *   (lookupRefund + createRefund); racing callers block, then re-read the
   *   payment as REFUNDED and return idempotently WITHOUT a provider call.
   *   The final transition is a guarded updateMany (status still SUCCEEDED),
   *   so even a mid-flight state change cannot produce a second refund.
   *
   * CRASH-WINDOW RECOVERY (Phase 5.8, deterministic): before creating any
   * refund the service calls razorpayGateway.lookupRefund() — the provider's
   * GET /v1/payments/:id/refunds read. If an external refund already exists
   * for the payment (a previous attempt reached Razorpay but the process died
   * before the DB commit), the service ADOPTS that refund and records the
   * refund metadata instead of issuing a second one. A found refund is only
   * adopted when its amount/currency EXACTLY equal the authoritative payment
   * amount (strict validation in the gateway); refunds that exist but do not
   * match cause a controlled 409 (fail closed — no second refund is issued).
   * The refund metadata (provider_refund_id, refunded_at, refund_amount,
   * refund_currency) and the SUCCEEDED -> REFUNDED flip are written together
   * in the SAME guarded updateMany, so a REFUNDED row always carries its
   * reconciliation facts.
   *
   * CRASH-WINDOW LIMITATION (honest, not exactly-once): the recovery lookup
   * closes the "retry after DB-loss" case, but a window still exists between
   * provider acceptance of a refund and the persisted REFUNDED state when the
   * create response AND a follow-up retry lookup are both lost (e.g. the
   * process dies twice, or the refund is not yet visible to the lookup read
   * and the crash happens before the commit). Razorpay offers no refund
   * idempotency key, so exactly-once external execution is NOT claimed here.
   * Two CONCURRENT in-flight requests can never both refund (the lock forbids
   * it) — only that residual crash path can, and reconciliation is possible
   * via the now-persisted provider_refund_id + provider refunds API.
   *
   * REFUND DOES NOT TOUCH INVENTORY, ORDER STATUS, OR THE INVOICE: no stock
   * movements, no order/orderItem/ShopMedicine/Medicine writes, and never an
   * invoice/invoiceItem/billingSnapshot write. Inventory restoration is
   * exclusively order cancellation's job (OrdersService.cancelOrder). The
   * Phase 5.7 invoice stays immutable across a refund — the refund only
   * records payment-side reconciliation state for the future Credit Note
   * phase. A SUCCEEDED payment on a CANCELLED order is therefore refundable
   * without a second stock restoration — cancellation already ran.
   */
  async refund(orderId: number, user: AuthenticatedUser): Promise<PaymentResponse> {
    const order = await this.resolveOwnedOrder(orderId, user);
    return this.lockAndRefund(order.id);
  }

  /** The serialized lock-and-refund core (see refund()). */
  private async lockAndRefund(orderId: number): Promise<PaymentResponse> {
    return this.prisma.$transaction(
      async (tx) => {
        const orderRows = await tx.$queryRaw<Array<{ id: number }>>`
          SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE
        `;
        if (orderRows.length === 0) {
          throw new NotFoundException("Order not found");
        }

        const payment = await tx.payment.findUnique({ where: { orderId } });
        if (!payment) {
          throw new NotFoundException("No payment has been initiated for this order");
        }

        if (payment.status === PaymentStatus.REFUNDED) {
          // Idempotent: this order is already fully refunded. Return the
          // current record — no provider call, no new refund.
          return this.withCheckout(payment);
        }
        if (payment.status !== PaymentStatus.SUCCEEDED) {
          throw new ConflictException(
            `Order #${orderId} payment is ${payment.status} — only a SUCCEEDED payment can be refunded`,
          );
        }
        if (payment.provider !== PaymentProvider.RAZORPAY) {
          // MANUAL payments cannot be refunded through any automated provider,
          // and a fake REFUNDED transition is worse than an explicit rejection.
          throw new BadRequestException(
            "Refunds are only supported for Razorpay payments on this server",
          );
        }
        if (!payment.providerPaymentId) {
          throw new ConflictException(
            `Order #${orderId} payment has no provider payment id — it cannot be refunded`,
          );
        }

        const amountPaise = this.amountPaiseOrThrow(payment.amount);

        // Phase 5.8 crash-window recovery (deterministic): BEFORE creating any
        // refund, ask the provider whether an external refund already exists
        // for this payment. A previous attempt that reached Razorpay but lost
        // its DB commit is recovered here — the pre-existing refund is adopted
        // instead of issuing a second one.
        const lookup = await this.razorpayGateway.lookupRefund({
          paymentId: payment.providerPaymentId,
          amountPaise,
        });

        let refund: RazorpayRefund;
        if (lookup.found) {
          refund = lookup.refund;
        } else {
          if (lookup.reason === "mismatch") {
            // A refund (or refunds) already exist on Razorpay but none is the
            // exact full-refund amount/currency we are authorised to record.
            // Creating a second refund could double-refund — fail closed with a
            // controlled conflict instead of guessing.
            throw new ConflictException(
              `Order #${orderId} already has a Razorpay refund that does not match the expected full refund`,
            );
          }
          // Provider call, still under the order-row lock: confirms the refund
          // BEFORE the payment can be marked REFUNDED. If this throws (503) the
          // whole transaction rolls back and the payment stays SUCCEEDED — a
          // payment is NEVER marked REFUNDED merely because a request was sent.
          refund = await this.razorpayGateway.createRefund({
            paymentId: payment.providerPaymentId,
            amountPaise,
          });
        }

        const refundedAt = new Date();
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.SUCCEEDED },
          data: {
            status: PaymentStatus.REFUNDED,
            providerRefundId: refund.id,
            refundedAt,
            // A full refund is (by contract) exactly Payment.amount in INR;
            // the gateway has already validated the provider-side amount to
            // match, so the authoritative row amount is stored verbatim.
            refundAmount: payment.amount,
            refundCurrency: "INR",
          },
        });
        if (updated.count === 0) {
          throw new ConflictException(
            "The payment state changed while refunding. Refresh and try again.",
          );
        }

        const fresh = await tx.payment.findUnique({ where: { id: payment.id } });
        if (!fresh) {
          throw new NotFoundException("Payment not found");
        }
        return this.withCheckout(fresh);
      },
      // Identical precedent to attachRazorpayOrder: one provider round-trip
      // inside the guard transaction needs headroom (Prisma default is 5s).
      { timeout: 20_000 },
    );
  }

  /**
   * POST /api/payments/webhook/razorpay — Razorpay server-to-server webhook.
   *
   * NO JWT authentication here by design. Authenticity is established ONLY
   * by verifying the X-Razorpay-Signature over the RAW request body with the
   * shared webhook secret (constant-time). The body must never be re-parsed
   * or re-serialized before verification.
   *
   * SUCCEEDED is written only when:
   *   signature valid AND event = payment.captured AND payment.order_id is
   *   THIS record's Razorpay order AND captured amount (in paise) equals the
   *   authoritative payment amount AND currency is INR.
   * Anything else (test events, unknown orders, amount mismatch, replays) is
   * acknowledged without mutation — no fake success, no inventory changes.
   */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    if (!rawBody || rawBody.length === 0) {
      throw new BadRequestException("Empty webhook body");
    }
    const ok = verifyWebhookSignature({
      rawBody,
      signature,
      webhookSecret: this.configService.get<string>("razorpay.webhookSecret", ""),
    });
    if (!ok) {
      throw new UnauthorizedException("Invalid Razorpay webhook signature");
    }

    let event: RazorpayWebhookPayload;
    try {
      event = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookPayload;
    } catch {
      throw new BadRequestException("Malformed webhook body");
    }

    const entity = event?.payload?.payment?.entity;
    if (!entity || typeof entity !== "object") {
      return { received: true, handled: false };
    }
    const razorpayOrderId = entity.order_id;
    if (typeof razorpayOrderId !== "string" || !razorpayOrderId.startsWith("order_")) {
      return { received: true, handled: false };
    }

    const record = await this.prisma.payment.findFirst({
      where: { providerOrderId: razorpayOrderId },
    });
    if (!record) {
      return { received: true, handled: false }; // not one of ours — never fabricate
    }

    if (event.event === "payment.failed") {
      await this.prisma.payment.updateMany({
        where: { id: record.id, status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] } },
        data: {
          status: PaymentStatus.FAILED,
          provider: PaymentProvider.RAZORPAY,
          providerPaymentId: typeof entity.id === "string" ? entity.id : record.providerPaymentId,
        },
      });
      return { received: true, handled: true, event: event.event };
    }

    if (event.event === "payment.captured") {
      if (
        entity.captured !== true ||
        entity.currency !== "INR" ||
        !Number.isSafeInteger(Number(entity.amount)) ||
        Number(entity.amount) !== toPaise(record.amount)
      ) {
        // Signature-valid but amount/currency mismatch (or non-captured): the
        // authoritative amount did not move. Acknowledge WITHOUT marking
        // SUCCEEDED — never record money that did not match.
        return { received: true, handled: false, reason: "amount-mismatch" };
      }
      const providerPaymentId = typeof entity.id === "string" ? entity.id : record.providerPaymentId;
      const updated = await this.prisma.payment.updateMany({
        where: { id: record.id, status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] } },
        data: {
          status: PaymentStatus.SUCCEEDED,
          provider: PaymentProvider.RAZORPAY,
          providerPaymentId,
        },
      });

      // Only the delivery that actually flipped the row to SUCCEEDED notifies —
      // mirrors verify(). A replayed/duplicate payment.captured (count === 0,
      // already SUCCEEDED) is idempotent and must NOT emit a second
      // PAYMENT_SUCCESSFUL notice.
      if (updated.count === 1) {
        this.notifications?.notifyReferenceSafely(
          NotificationReferenceType.ORDER,
          record.orderId,
          NotificationEventType.PAYMENT_SUCCESSFUL,
        );
      }

      return { received: true, handled: true, event: event.event };
    }

    return { received: true, handled: false };
  }

  /** Reject initiating against an already-paid or cancelled payment. */
  private assertReinitiable(orderId: number, payment: PaymentRow): void {
    if (payment.status === PaymentStatus.SUCCEEDED || payment.status === PaymentStatus.REFUNDED) {
      throw new ConflictException(`Order #${orderId} has already been paid`);
    }
    if (payment.status === PaymentStatus.CANCELLED) {
      throw new ConflictException(
        `The payment for order #${orderId} is cancelled and cannot be re-initiated`,
      );
    }
  }

  /** Reject initiating a payment for an order that is not cash-worthy PENDING. */
  private assertPayableOrder(orderId: number, orderStatus: OrderStatus): void {
    if (orderStatus === OrderStatus.CANCELLED) {
      throw new ConflictException(
        `Order #${orderId} is cancelled — a payment cannot be created for it`,
      );
    }
    if (orderStatus === OrderStatus.COMPLETED) {
      throw new ConflictException(
        `Order #${orderId} is already completed — the payment window is closed`,
      );
    }
    if (OTHER_ACTIVE_STATUSES.has(orderStatus)) {
      throw new ConflictException(
        `Order #${orderId} is already ${orderStatus} — payments can only be initiated while the order is PENDING`,
      );
    }
  }

  /**
   * Attach a single Razorpay order to the payment row — the non-negotiable
   * no-duplicate-Razorpay-order invariant.
   *
   * CONCURRENCY: the whole attach runs in one transaction that first takes a
   * `SELECT ... FOR UPDATE` lock on the ORDER row — the exact lock the
   * cancellation path takes (OrdersService.cancelOrder). Concurrent
   * initiations for the same order therefore SERIALIZE here: exactly one
   * caller ever holds the lock, and only that one calls
   * razorpayGateway.createOrder. The others block, then see the just-committed
   * provider_order_id and REUSE it. Cancellation is serialized too: if a
   * cancel wins the lock the order re-checks as CANCELLED and no external
   * order is created at all.
   *
   * Locking the order row (not just the payment row) is deliberate: it shares
   * the same arbitration point as cancellation, so order state and payment
   * state are re-asserted under the lock before Razorpay is touched.
   *
   * The conditional updateMany (providerOrderId still null, status payable)
   * remains as a belt-and-braces guard; under the lock it always wins.
   */
  private async attachRazorpayOrder(payment: PaymentRow, amountPaise: number): Promise<PaymentRow> {
    return this.prisma.$transaction(
      async (tx) => {
        const orderRows = await tx.$queryRaw<Array<{ id: number; status: OrderStatus }>>`
          SELECT id, status FROM orders WHERE id = ${payment.orderId} FOR UPDATE
        `;
        if (orderRows.length === 0) {
          throw new NotFoundException("Order not found");
        }
        this.assertPayableOrder(payment.orderId, orderRows[0].status);

        const locked = await tx.payment.findUnique({ where: { id: payment.id } });
        if (!locked) {
          throw new NotFoundException("Payment not found");
        }
        this.assertReinitiable(payment.orderId, locked);
        if (locked.providerOrderId) {
          // A concurrent initiation already attached while we waited for the
          // lock — reuse its order. No external call.
          return locked;
        }

        const razorpayOrder = await this.razorpayGateway.createOrder({
          amountPaise,
          currency: "INR",
          receipt: `ORDER-${payment.orderId}`,
          notes: { orderId: String(payment.orderId) },
        });

        const updated = await tx.payment.updateMany({
          where: {
            id: payment.id,
            providerOrderId: null,
            status: { in: [...PAYABLE_STATUSES] },
          },
          data: {
            provider: PaymentProvider.RAZORPAY,
            providerOrderId: razorpayOrder.id,
          },
        });

        if (updated.count === 0) {
          const current = await tx.payment.findUnique({ where: { id: payment.id } });
          if (!current) {
            throw new NotFoundException("Payment not found");
          }
          return current;
        }

        const fresh = await tx.payment.findUnique({ where: { id: payment.id } });
        if (!fresh) {
          throw new NotFoundException("Payment not found");
        }
        return fresh;
      },
      // The transaction spans ONE provider round-trip; give it headroom so a
      // slow Razorpay call under contention cannot abort a legit attachment
      // (the Prisma default is 5s).
      { timeout: 20_000 },
    );
  }

  private amountPaiseOrThrow(subtotal: Decimal): number {
    try {
      return toPaise(subtotal);
    } catch {
      throw new BadRequestException("The order amount is not payable in INR paise");
    }
  }

  /** Server-derived checkout payload — only for a payable payment that has a
   *  real Razorpay order. Never includes a secret. */
  private buildCheckout(payment: PaymentRow): CheckoutInfo | null {
    if (!payment.providerOrderId || !PAYABLE_STATUSES.has(payment.status)) {
      return null;
    }
    return {
      keyId: this.configService.get<string>("razorpay.keyId", ""),
      orderId: payment.providerOrderId,
      amountPaise: toPaise(payment.amount),
      currency: payment.currency,
    };
  }

  private withCheckout(payment: PaymentRow): PaymentResponse {
    return { ...formatPayment(payment), checkout: this.buildCheckout(payment) };
  }

  /**
   * Internal: resolve the order row with ownership rules. CUSTOMER must own
   * the order; STAFF/ADMIN may read any. Ownership comes from the JWT id —
   * never from the request. Foreign/nonexistent ids share one 404.
   */
  private async resolveOwnedOrder(orderId: number, user: AuthenticatedUser): Promise<PaymentOrderRow> {
    const isStaff = user.role === Role.STAFF || user.role === Role.ADMIN;
    const select = {
      id: true,
      userId: true,
      status: true,
      subtotal: true,
    } satisfies Prisma.OrderSelect;

    const order = isStaff
      ? await this.prisma.order.findUnique({ where: { id: orderId }, select })
      : await this.prisma.order.findFirst({ where: { id: orderId, userId: user.id }, select });

    if (!order) {
      throw new NotFoundException("Order not found");
    }
    return order;
  }
}

/** Loose Razorpay webhook payload — validated at runtime. */
type RazorpayWebhookPayload = {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: unknown;
        order_id?: unknown;
        amount?: unknown;
        currency?: unknown;
        captured?: unknown;
      };
    };
  };
};