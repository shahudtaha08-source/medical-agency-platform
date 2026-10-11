import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { NotificationEventType, NotificationReferenceType, PaymentProvider, PaymentStatus, Prisma, Role } from "@prisma/client";
import { createHmac } from "crypto";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { PaymentsService } from "./payments.service";
import { InitiatePaymentDto } from "./dto/initiate-payment.dto";
import { VerifyPaymentDto } from "./dto/verify-payment.dto";
import { RefundPaymentDto } from "./dto/refund-payment.dto";
import type { AuthenticatedUser } from "../auth/jwt-payload.interface";

/**
 * In-memory unit tests for PaymentsService (Phase 4.2 â€” Razorpay gateway).
 *
 * The mock reproduces the exact Prisma shapes the service uses, including the
 * @unique(orderId) constraint â€” payment.create throws the real Prisma P2002
 * code on a duplicate, so the idempotent race path is exercised honestly
 * without a database. The Razorpay gateway is faked at the adapter boundary,
 * and signatures are generated the OFFICIAL way (HMAC-SHA256) so the verify /
 * webhook paths run against real cryptography, not stubbed booleans.
 *
 * Safety rules exercised explicitly:
 *   - SUCCEEDED is written ONLY after signature verification (verify path) or
 *     a signature-valid, amount-exact `payment.captured` webhook.
 *   - The webhook never touches order status or inventory â€” no fabricated
 *     success, no double deduction, no state promotion of a FAILED payment.
 *   - A duplicate webhook / replay is a no-op; one Razorpay order per logical
 *     attempt, forever.
 */

const D = (v: string) => new Prisma.Decimal(v);
const KEY_ID = "rzp_test_keyid";
const KEY_SECRET = "test_key_secret";
const WEBHOOK_SECRET = "test_webhook_secret";

const hmac = (secret: string, data: string) =>
  createHmac("sha256", secret).update(data).digest("hex");
/** Official Razorpay payment signature: HMAC-SHA256(order_id|payment_id, key_secret). */
const paymentSign = (orderId: string, paymentId: string) => hmac(KEY_SECRET, `${orderId}|${paymentId}`);
/** Official Razorpay webhook signature: HMAC-SHA256(raw body, webhook_secret). */
const webhookSign = (body: string) => hmac(WEBHOOK_SECRET, body);

const P2002 = Object.assign(new Error("Unique constraint failed on the fields: (`order_id`)"), {
  code: "P2002",
});

const capturedEntity = (paymentId: string, orderId: string, amount: number, currency = "INR") => ({
  entity: { id: paymentId, order_id: orderId, amount, currency, captured: true },
});
const failedEntity = (paymentId: string, orderId: string) => ({
  entity: { id: paymentId, order_id: orderId, amount: 18000, currency: "INR" },
});

function buildEnv(overrides?: {
  payments?: any[];
  createOrder?: (input: { amountPaise: number; currency: string; receipt: string; notes: Record<string, string> }) => Promise<{ id: string; amount: number; currency: string }>;
  createRefund?: (input: { paymentId: string; amountPaise: number }) => Promise<{ id: string; amount: number; currency: string }>;
  lookupRefund?: (input: { paymentId: string; amountPaise: number }) => Promise<
    { found: true; refund: { id: string; amount: number; currency: string } }
    | { found: false; reason: "none" | "mismatch" }
  >;
  config?: Record<string, string>;
  notifications?: { notifyReferenceSafely: jest.Mock };
}) {
  const configMap = overrides?.config ?? {
    "razorpay.keyId": KEY_ID,
    "razorpay.keySecret": KEY_SECRET,
    "razorpay.webhookSecret": WEBHOOK_SECRET,
  };
  const config = {
    get: jest.fn((key: string, fallback?: string) => configMap[key] ?? fallback ?? ""),
  };

  const orderRows = [
    { id: 1, userId: 1, status: "PENDING", subtotal: D("180.00") },
    { id: 2, userId: 2, status: "PENDING", subtotal: D("45.00") },
    { id: 3, userId: 1, status: "CANCELLED", subtotal: D("10.00") },
    { id: 4, userId: 1, status: "COMPLETED", subtotal: D("20.00") },
    { id: 5, userId: 1, status: "CONFIRMED", subtotal: D("30.00") },
    { id: 6, userId: 1, status: "PROCESSING", subtotal: D("40.00") },
    { id: 7, userId: 1, status: "READY", subtotal: D("50.00") },
  ];

  const payments: any[] = overrides?.payments ?? [];
  let nextPaymentId = 1;
  let createCalls = 0;
  let orderSeq = 0;
  let refundSeq = 0;

  const gateway = {
    createOrder:
      overrides?.createOrder ??
      jest.fn(async (input: { amountPaise: number; currency: string }) => ({
        id: `order_mock_${++orderSeq}`,
        amount: input.amountPaise,
        currency: input.currency,
      })),
    createRefund:
      overrides?.createRefund ??
      jest.fn(async (input: { paymentId: string; amountPaise: number }) => ({
        id: `rfnd_mock_${++refundSeq}`,
        amount: input.amountPaise,
        currency: "INR",
      })),
    // Phase 5.8: every refund first asks the provider whether an external
    // refund already exists. Default: no refund exists â†’ a fresh create may
    // proceed (the pre-recovery happy path).
    lookupRefund:
      overrides?.lookupRefund ??
      jest.fn(async () => ({ found: false as const, reason: "none" as const })),
  };

  const prisma = {
    order: {
      findUnique: jest.fn(async ({ where: { id } }: any) => orderRows.find((o) => o.id === id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => {
        const row = orderRows.find((o) => o.id === where.id && (!where.userId || o.userId === where.userId));
        return row ?? null;
      }),
      update: jest.fn(),
    },
    payment: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.orderId !== undefined) return payments.find((p) => p.orderId === where.orderId) ?? null;
        if (where.id !== undefined) return payments.find((p) => p.id === where.id) ?? null;
        return null;
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        payments.find((p) => p.providerOrderId === where.providerOrderId) ?? null),
      create: jest.fn(async ({ data }: any) => {
        createCalls += 1;
        if (payments.some((p) => p.orderId === data.orderId)) throw P2002;
        const payment = {
          id: nextPaymentId++,
          orderId: data.orderId,
          amount: data.amount,
          currency: data.currency,
          status: data.status,
          provider: data.provider,
          providerPaymentId: data.providerPaymentId ?? null,
          providerOrderId: data.providerOrderId ?? null,
          providerRefundId: data.providerRefundId ?? null,
          refundedAt: data.refundedAt ?? null,
          refundAmount: data.refundAmount ?? null,
          refundCurrency: data.refundCurrency ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        payments.push(payment);
        return payment;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const rows = payments.filter((p) => {
          if (where.id !== undefined && p.id !== where.id) return false;
          if (where.orderId !== undefined && p.orderId !== where.orderId) return false;
          if (where.providerOrderId !== undefined && p.providerOrderId !== where.providerOrderId) return false;
          if (where.status) {
            const statusIn = Array.isArray(where.status?.in) ? where.status.in : null;
            if (statusIn && !statusIn.includes(p.status)) return false;
          }
          return true;
        });
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      }),
    },
    inventoryBatch: { update: jest.fn() },
    stockMovement: { create: jest.fn() },
    __fixtures: { orderRows, payments },
    __createCalls: () => createCalls,
  };

  // Phase 4.2A: the attach path now runs inside a Prisma interactive
  // `$transaction` that takes `SELECT ... FOR UPDATE` on the ORDER row (the
  // project's standard serialization seam, same as cancellation). The mock
  // serializes transaction callbacks one-at-a-time â€” the same guarantee the
  // row lock gives the real database â€” so a `Promise.all` of two initiations
  // exercises the "second caller blocks, then reuses the winner's order" path.
  let txChain: Promise<unknown> = Promise.resolve();
  prisma.$transaction = jest.fn((fn: (tx: unknown) => Promise<unknown>) => {
    const next = txChain.then(() => fn(prisma));
    txChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  });
  prisma.$queryRaw = jest.fn(async (_strings: TemplateStringsArray, ...params: unknown[]) => {
    const id = Number(params[0]);
    const row = orderRows.find((o) => o.id === id);
    return row ? [{ id: row.id, status: row.status }] : [];
  });

  const notifications =
    overrides?.notifications ?? { notifyReferenceSafely: jest.fn() };
  const service = new PaymentsService(prisma as any, config as any, gateway as any, notifications as any);
  return { service, prisma, gateway, config, notifications };
}

function seedPayment(
  env: ReturnType<typeof buildEnv>,
  overrides: Partial<Record<
    "id" | "orderId" | "amount" | "status" | "provider" | "providerPaymentId" | "providerOrderId"
    | "providerRefundId" | "refundedAt" | "refundAmount" | "refundCurrency",
    unknown
  >>,
) {
  env.prisma.__fixtures.payments.push({
    id: overrides.id ?? 1,
    orderId: overrides.orderId ?? 1,
    amount: (overrides.amount as Prisma.Decimal) ?? D("180.00"),
    currency: "INR",
    status: overrides.status ?? PaymentStatus.PENDING,
    provider: overrides.provider ?? PaymentProvider.MANUAL,
    providerPaymentId: overrides.providerPaymentId ?? null,
    providerOrderId: overrides.providerOrderId ?? null,
    providerRefundId: overrides.providerRefundId ?? null,
    refundedAt: overrides.refundedAt ?? null,
    refundAmount: overrides.refundAmount ?? null,
    refundCurrency: overrides.refundCurrency ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

const cust1: AuthenticatedUser = { id: 1, email: "cust1@test", role: Role.CUSTOMER, fullName: "Customer One", phone: "111", isActive: true };
const cust2: AuthenticatedUser = { id: 2, email: "cust2@test", role: Role.CUSTOMER, fullName: "Customer Two", phone: "222", isActive: true };
const staff: AuthenticatedUser = { id: 3, email: "staff@test", role: Role.STAFF, fullName: "Staff User", phone: "333", isActive: true };
const admin: AuthenticatedUser = { id: 4, email: "admin@test", role: Role.ADMIN, fullName: "Admin User", phone: "444", isActive: true };

describe("PaymentsService â€” initiate (POST /api/orders/:id/payment)", () => {
  it("creates the PAYMENT intent with the server-derived amount and attaches ONE real Razorpay order", async () => {
    const env = buildEnv();
    const payment = await env.service.initiate(1, cust1);

    expect(payment.paymentId).toBe(1);
    expect(payment.orderId).toBe(1);
    expect(payment.amount).toBe("180.00");
    expect(payment.currency).toBe("INR");
    expect(payment.status).toBe(PaymentStatus.PENDING);
    expect(payment.provider).toBe(PaymentProvider.RAZORPAY);
    expect(payment.providerPaymentId).toBeNull();
    expect(payment.providerOrderId).toBe("order_mock_1");
    // The frontend-visible checkout payload is server-derived (public key id only).
    expect(payment.checkout).toEqual({
      keyId: KEY_ID,
      orderId: "order_mock_1",
      amountPaise: 18000,
      currency: "INR",
    });
  });

  it("charges Razorpay in paise derived from the authoritative order subtotal â€” never a client number", async () => {
    const env = buildEnv();
    await env.service.initiate(1, cust1);

    const data = (env.prisma.payment.create as jest.Mock).mock.calls[0][0].data;
    expect(data.amount.equals(D("180.00"))).toBe(true);
    // The Razorpay order is created for exactly 18000 paise = order.subtotal.
    expect(env.gateway.createOrder).toHaveBeenCalledWith({
      amountPaise: 18000,
      currency: "INR",
      receipt: "ORDER-1",
      notes: { orderId: "1" },
    });
    // The service signature accepts NO amount â€” nothing external can supply it.
    expect(env.prisma.__fixtures.payments[0].amount.toFixed(2)).toBe("180.00");
  });

  it("reuses the exact same Razorpay order id on a duplicate initiation â€” never a second order", async () => {
    const env = buildEnv();
    const first = await env.service.initiate(1, cust1);
    const second = await env.service.initiate(1, cust1);

    expect(second.paymentId).toBe(first.paymentId);
    expect(second.providerOrderId).toBe(first.providerOrderId);
    expect(env.prisma.__fixtures.payments).toHaveLength(1);
    expect(env.prisma.__createCalls()).toBe(1);
    expect(env.gateway.createOrder).toHaveBeenCalledTimes(1);
  });

  it("survives a racing double-create â€” one writer wins, the loser re-fetches the winner's row (no duplicate)", async () => {
    const env = buildEnv();
    seedPayment(env, {});

    const payment = await env.service.initiate(1, cust1);
    expect(payment.paymentId).toBe(1);
    expect(payment.status).toBe(PaymentStatus.PENDING);
    expect(payment.providerOrderId).toBe("order_mock_1");
    expect(env.prisma.__fixtures.payments).toHaveLength(1);
    expect(env.gateway.createOrder).toHaveBeenCalledTimes(1);
  });

  it("concurrent first-time initiations serialize â€” exactly ONE external Razorpay order, ONE Payment row, both callers reuse it", async () => {
    const env = buildEnv();

    const [a, b] = await Promise.all([
      env.service.initiate(1, cust1),
      env.service.initiate(1, cust1),
    ]);

    expect(a.paymentId).toBe(b.paymentId);
    expect(a.providerOrderId).toBeTruthy();
    // Both callers receive the SAME persisted payment and the SAME order id.
    expect(b.providerOrderId).toBe(a.providerOrderId);
    expect(env.prisma.__fixtures.payments).toHaveLength(1);
    expect(env.prisma.__fixtures.payments[0].providerOrderId).toBe(a.providerOrderId);
    // Both raced to create the row; the unique constraint settled it.
    expect(env.prisma.__createCalls()).toBe(2);
    // The concurrency invariant: Razorpay was touched exactly ONCE, not twice.
    expect(env.gateway.createOrder).toHaveBeenCalledTimes(1);
    expect(a.checkout?.orderId).toBe(a.providerOrderId);
  });

  it("concurrent re-attach of the same unattached payment â€” still exactly ONE external order", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.MANUAL });

    const [a, b] = await Promise.all([
      env.service.initiate(1, cust1),
      env.service.initiate(1, cust1),
    ]);

    expect(a.paymentId).toBe(b.paymentId);
    expect(b.providerOrderId).toBe(a.providerOrderId);
    expect(env.prisma.__fixtures.payments).toHaveLength(1);
    expect(env.prisma.__fixtures.payments[0].providerOrderId).toBe(a.providerOrderId);
    expect(env.gateway.createOrder).toHaveBeenCalledTimes(1);
  });

  it("re-uses an existing PENDING/PROCESSING payment and its Razorpay order without re-attaching", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: "order_mock_7" });

    const payment = await env.service.initiate(1, cust1);
    expect(payment.paymentId).toBe(1);
    expect(payment.providerOrderId).toBe("order_mock_7");
    expect(env.gateway.createOrder).not.toHaveBeenCalled();
  });

  it("keeps a FAILED payment reusable for a retry on the SAME Razorpay order (no new order)", async () => {
    const env = buildEnv();
    seedPayment(env, { status: PaymentStatus.FAILED, provider: PaymentProvider.RAZORPAY, providerOrderId: "order_mock_5" });

    const payment = await env.service.initiate(1, cust1);
    expect(payment.status).toBe(PaymentStatus.FAILED);
    expect(payment.providerOrderId).toBe("order_mock_5");
    expect(payment.checkout?.orderId).toBe("order_mock_5");
    expect(env.gateway.createOrder).not.toHaveBeenCalled();
  });

  it("rejects re-initiation of an already-paid order with 409 â€” never charges twice", async () => {
    for (const status of [PaymentStatus.SUCCEEDED, PaymentStatus.REFUNDED]) {
      const env = buildEnv();
      seedPayment(env, { status, providerPaymentId: "pay_live_1" });

      await expect(env.service.initiate(1, cust1)).rejects.toBeInstanceOf(ConflictException);
      expect(env.gateway.createOrder).not.toHaveBeenCalled();
    }
  });

  it("rejects re-initiation of a CANCELLED payment with 409", async () => {
    const env = buildEnv();
    seedPayment(env, { status: PaymentStatus.CANCELLED });

    await expect(env.service.initiate(1, cust1)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createOrder).not.toHaveBeenCalled();
  });

  it("rejects another customer's order with 404 â€” no existence leak, nothing created", async () => {
    const env = buildEnv();
    await expect(env.service.initiate(1, cust2)).rejects.toBeInstanceOf(NotFoundException);
    expect(env.prisma.__fixtures.payments).toHaveLength(0);
    expect(env.gateway.createOrder).not.toHaveBeenCalled();
  });

  it("rejects a nonexistent order with 404 â€” nothing created", async () => {
    const env = buildEnv();
    await expect(env.service.initiate(999, cust1)).rejects.toBeInstanceOf(NotFoundException);
    expect(env.prisma.__fixtures.payments).toHaveLength(0);
  });

  it("rejects a CANCELLED order with 409 â€” no payment can exist for a cancelled order", async () => {
    const env = buildEnv();
    await expect(env.service.initiate(3, cust1)).rejects.toBeInstanceOf(ConflictException);
    expect(env.prisma.__fixtures.payments).toHaveLength(0);
    expect(env.gateway.createOrder).not.toHaveBeenCalled();
  });

  it("rejects a COMPLETED order with 409 â€” the payment window is closed", async () => {
    const env = buildEnv();
    await expect(env.service.initiate(4, cust1)).rejects.toBeInstanceOf(ConflictException);
    expect(env.prisma.__fixtures.payments).toHaveLength(0);
  });

  it("rejects orders already past PENDING (CONFIRMED/PROCESSING/READY) with 409", async () => {
    for (const orderId of [5, 6, 7]) {
      const env = buildEnv();
      await expect(env.service.initiate(orderId, cust1)).rejects.toBeInstanceOf(ConflictException);
      expect(env.prisma.__fixtures.payments).toHaveLength(0);
    }
  });

  it("propagates a Razorpay order-creation failure and leaves the intent open for a safe retry", async () => {
    const env = buildEnv({
      createOrder: jest.fn()
        .mockRejectedValueOnce(new ServiceUnavailableException("Razorpay is not configured"))
        .mockResolvedValueOnce({ id: "order_mock_9", amount: 18000, currency: "INR" }),
    });

    await expect(env.service.initiate(1, cust1)).rejects.toBeInstanceOf(ServiceUnavailableException);
    // The intent row exists but was never fabricated as paid; no duplicate was created.
    expect(env.prisma.__fixtures.payments).toHaveLength(1);
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
    expect(env.prisma.__fixtures.payments[0].providerOrderId).toBeNull();
    expect(env.prisma.__fixtures.payments[0].provider).toBe(PaymentProvider.MANUAL);

    // Retrying the SAME logical payment attaches ONE order â€” no duplicate.
    const retried = await env.service.initiate(1, cust1);
    expect(retried.providerOrderId).toBe("order_mock_9");
    expect(retried.status).toBe(PaymentStatus.PENDING);
    expect(env.prisma.__fixtures.payments).toHaveLength(1);
    expect(env.gateway.createOrder).toHaveBeenCalledTimes(2);
  });
});

describe("PaymentsService â€” find (GET /api/orders/:id/payment)", () => {
  it("a customer can read their own order's payment (checkout info present while payable)", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: "order_mock_1" });

    const payment = await env.service.findForOrder(1, cust1);
    expect(payment.paymentId).toBe(1);
    expect(payment.orderId).toBe(1);
    expect(payment.amount).toBe("180.00");
    expect(payment.checkout?.orderId).toBe("order_mock_1");
  });

  it("a customer cannot read another customer's order â€” 404 with no existence leak", async () => {
    const env = buildEnv();
    seedPayment(env, {});
    await expect(env.service.findForOrder(1, cust2)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a customer gets 404 when the order has no payment yet (nothing fabricated)", async () => {
    const env = buildEnv();
    await expect(env.service.findForOrder(1, cust1)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("STAFF can read any order's payment", async () => {
    const env = buildEnv();
    seedPayment(env, { orderId: 2, id: 7, amount: D("45.00") });
    const payment = await env.service.findForOrder(2, staff);
    expect(payment.paymentId).toBe(7);
    expect(payment.amount).toBe("45.00");
  });

  it("ADMIN can read any order's payment", async () => {
    const env = buildEnv();
    seedPayment(env, { orderId: 2, id: 7, amount: D("45.00") });
    const payment = await env.service.findForOrder(2, admin);
    expect(payment.paymentId).toBe(7);
  });

  it("exposes NO checkout payload for a terminal (SUCCEEDED) payment", async () => {
    const env = buildEnv();
    seedPayment(env, { status: PaymentStatus.SUCCEEDED, provider: PaymentProvider.RAZORPAY, providerOrderId: "order_mock_1", providerPaymentId: "pay_live_1" });

    const payment = await env.service.findForOrder(1, cust1);
    expect(payment.checkout).toBeNull();
    expect(payment.providerPaymentId).toBe("pay_live_1");
  });
});

describe("PaymentsService â€” verify (POST /api/orders/:id/payment/verify)", () => {
  const rzOrder = "order_mock_1";
  const rzPay = "pay_test_a";

  it("marks the payment SUCCEEDED ONLY after a cryptographically valid signature for THIS order", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    const payment = await env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto);

    expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
    expect(payment.provider).toBe(PaymentProvider.RAZORPAY);
    expect(payment.providerPaymentId).toBe(rzPay);
    expect(payment.checkout).toBeNull();
  });

  it("verification NEVER mutates inventory, stock movements, or the order row", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    await env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto);

    // Deduction/restoration happened exclusively at order create/cancel time.
    expect(env.prisma.inventoryBatch.update).not.toHaveBeenCalled();
    expect(env.prisma.stockMovement.create).not.toHaveBeenCalled();
    // Order.status is never changed by the payment flow (confirmation is a
    // separate staff workflow).
    expect(env.prisma.order.update).not.toHaveBeenCalled();
  });

  it("the serialized PaymentResponse NEVER exposes a provider secret", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    const payment = await env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto);

    expect(payment.checkout).toBeNull();
    const serialized = JSON.stringify(payment).toLowerCase();
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("key_id");
  });

  it("rejects an invalid signature with 400 and mutates NOTHING (no fabricated success)", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    await expect(env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: "deadbeef",
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(BadRequestException);

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
    expect(env.prisma.__fixtures.payments[0].providerPaymentId).toBeNull();
  });

  it("rejects a MISSING signature with 400 and mutates nothing", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    await expect(env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: "",
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(BadRequestException);

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });

  it("rejects a signature for a DIFFERENT order id â€” a valid HMAC for another order is not payment for this one", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    const otherOrder = "order_mock_OTHER";
    await expect(env.service.verify(1, cust1, {
      razorpayOrderId: otherOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(otherOrder, rzPay), // cryptographically valid â€” but wrong order
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(BadRequestException);

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });

  it("rejects a different payment id once the order is already SUCCEEDED (paid for good)", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.SUCCEEDED, providerPaymentId: "pay_test_A" });

    await expect(env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: "pay_test_B",
      razorpaySignature: paymentSign(rzOrder, "pay_test_B"),
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(ConflictException);
  });

  it("replays the SAME verified success idempotently as a no-op success", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.SUCCEEDED, providerPaymentId: rzPay });

    const payment = await env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto);

    expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
    expect(payment.providerPaymentId).toBe(rzPay);
  });

  it("rejects a REFUNDED or CANCELLED payment with 409", async () => {
    for (const status of [PaymentStatus.REFUNDED, PaymentStatus.CANCELLED]) {
      const env = buildEnv();
      seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status });
      await expect(env.service.verify(1, cust1, {
        razorpayOrderId: rzOrder,
        razorpayPaymentId: rzPay,
        razorpaySignature: paymentSign(rzOrder, rzPay),
      } as VerifyPaymentDto)).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it("returns 404 when no payment has been initiated for the order", async () => {
    const env = buildEnv();
    await expect(env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("returns 404 for another customer's order â€” no existence leak", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder });
    await expect(env.service.verify(1, cust2, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("fails safely with a BadRequest when Razorpay is unconfigured (empty key secret)", async () => {
    const env = buildEnv({ config: { "razorpay.keyId": "", "razorpay.keySecret": "", "razorpay.webhookSecret": "" } });
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    await expect(env.service.verify(1, cust1, {
      razorpayOrderId: rzOrder,
      razorpayPaymentId: rzPay,
      razorpaySignature: paymentSign(rzOrder, rzPay),
    } as VerifyPaymentDto)).rejects.toBeInstanceOf(BadRequestException);

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });
});

describe("PaymentsService â€” refund (POST /api/orders/:id/payment/refund)", () => {
  const rzOrder = "order_mock_1";
  const rzPay = "pay_capture_1";
  const SUCCEEDED_PAYMENT = {
    provider: PaymentProvider.RAZORPAY,
    providerOrderId: rzOrder,
    providerPaymentId: rzPay,
    status: PaymentStatus.SUCCEEDED,
  };

  it("refunds a SUCCEEDED Razorpay payment with the authoritative full amount in paise and marks it REFUNDED", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    const payment = await env.service.refund(1, staff);

    expect(env.gateway.createRefund).toHaveBeenCalledTimes(1);
    expect(env.gateway.createRefund).toHaveBeenCalledWith({ paymentId: rzPay, amountPaise: 18000 });
    expect(payment.status).toBe(PaymentStatus.REFUNDED);
    expect(payment.providerPaymentId).toBe(rzPay);
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.REFUNDED);
  });

  it("rejects refunding a PENDING payment", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });

  it("rejects refunding a PROCESSING payment", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PROCESSING });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
  });

  it("rejects refunding a FAILED payment", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.FAILED });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
  });

  it("rejects refunding a CANCELLED payment", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.CANCELLED });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
  });

  it("an already-REFUNDED payment is idempotent â€” no provider call, no second refund", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT, status: PaymentStatus.REFUNDED });

    const payment = await env.service.refund(1, staff);

    expect(payment.status).toBe(PaymentStatus.REFUNDED);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
  });

  it("safely rejects a payment with no provider payment id", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, providerPaymentId: null, status: PaymentStatus.SUCCEEDED });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
  });

  it("a MANUAL SUCCEEDED payment is a clear unsupported response â€” never falsely REFUNDED", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.MANUAL, status: PaymentStatus.SUCCEEDED });

    let thrown: unknown;
    try {
      await env.service.refund(1, staff);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as Error).message).toMatch(/only supported for Razorpay payments/i);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
  });

  it("a provider refund failure NEVER marks the payment REFUNDED and leaks no provider error", async () => {
    const env = buildEnv({
      createRefund: jest.fn().mockRejectedValue(
        new ServiceUnavailableException("Razorpay refund failed"),
      ),
    });
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    let thrown: unknown;
    try {
      await env.service.refund(1, staff);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify(thrown)).not.toContain("insufficient");
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
  });

  it("concurrent refund attempts create exactly ONE external refund and end REFUNDED", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    const [a, b] = await Promise.all([env.service.refund(1, staff), env.service.refund(1, admin)]);

    expect(env.gateway.createRefund).toHaveBeenCalledTimes(1);
    expect(a.status).toBe(PaymentStatus.REFUNDED);
    expect(b.status).toBe(PaymentStatus.REFUNDED);
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.REFUNDED);
  });

  it("a second sequential refund request never calls the provider again (idempotent, not re-issued)", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    await env.service.refund(1, staff);
    const again = await env.service.refund(1, admin);

    expect(again.status).toBe(PaymentStatus.REFUNDED);
    expect(env.gateway.createRefund).toHaveBeenCalledTimes(1);
  });

  it("refund NEVER modifies inventory, stock movements, or the order", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    await env.service.refund(1, staff);

    expect(env.prisma.inventoryBatch.update).not.toHaveBeenCalled();
    expect(env.prisma.stockMovement.create).not.toHaveBeenCalled();
    expect(env.prisma.order.update).not.toHaveBeenCalled();
  });

  it("a SUCCEEDED payment on a CANCELLED order is refundable â€” no stock restoration is repeated", async () => {
    const env = buildEnv();
    seedPayment(env, { orderId: 3, id: 9, ...SUCCEEDED_PAYMENT });

    const payment = await env.service.refund(3, admin);

    expect(payment.status).toBe(PaymentStatus.REFUNDED);
    expect(env.prisma.inventoryBatch.update).not.toHaveBeenCalled();
    expect(env.prisma.stockMovement.create).not.toHaveBeenCalled();
  });

  it("a nonexistent order is the same safe 404", async () => {
    const env = buildEnv();
    await expect(env.service.refund(999, staff)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("an order with no payment is a safe 404 (nothing fabricated)", async () => {
    const env = buildEnv();
    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("exposes only the safe payment fields on a refunded response (no checkout, no secret)", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    const payment = await env.service.refund(1, staff);

    expect(payment.checkout).toBeNull();
    const serialized = JSON.stringify(payment).toLowerCase();
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("key_id");
  });

  it("persists the exact refund reconciliation metadata (refund amount == Payment.amount, INR)", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    const payment = await env.service.refund(1, staff);
    const record = env.prisma.__fixtures.payments[0];

    expect(record.status).toBe(PaymentStatus.REFUNDED);
    expect(record.providerRefundId).toMatch(/^rfnd_mock_/);
    expect(record.refundedAt).toBeInstanceOf(Date);
    expect(record.refundAmount!.toFixed(2)).toBe("180.00");
    expect(record.refundCurrency).toBe("INR");
    // The response exposes the same reconciliation facts to staff/admin.
    expect(payment.providerRefundId).toBe(record.providerRefundId);
    expect(payment.refundedAt).toBeInstanceOf(Date);
    expect(payment.refundAmount).toBe("180.00");
    expect(payment.refundCurrency).toBe("INR");
  });

  it("performs the provider refund-recovery lookup BEFORE creating a fresh refund", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    await env.service.refund(1, staff);

    expect(env.gateway.lookupRefund).toHaveBeenCalledTimes(1);
    expect(env.gateway.lookupRefund).toHaveBeenCalledWith({ paymentId: rzPay, amountPaise: 18000 });
    expect(env.gateway.createRefund).toHaveBeenCalledTimes(1);
  });

  it("adopts an already-existing external refund instead of creating a second one (crash-window recovery)", async () => {
    const env = buildEnv({
      lookupRefund: jest.fn(async () => ({
        found: true as const,
        refund: { id: "rfnd_crash_window_1", amount: 18000, currency: "INR" },
      })),
    });
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    const payment = await env.service.refund(1, staff);

    expect(env.gateway.createRefund).not.toHaveBeenCalled();
    expect(payment.status).toBe(PaymentStatus.REFUNDED);
    expect(payment.providerRefundId).toBe("rfnd_crash_window_1");
    expect(payment.refundAmount).toBe("180.00");
    const record = env.prisma.__fixtures.payments[0];
    expect(record.providerRefundId).toBe("rfnd_crash_window_1");
    expect(record.refundAmount!.toFixed(2)).toBe("180.00");
    expect(record.refundCurrency).toBe("INR");
  });

  it("fails closed when Razorpay holds refunds that do not match the full refund â€” no second refund issued", async () => {
    const env = buildEnv({
      lookupRefund: jest.fn(async () => ({ found: false as const, reason: "mismatch" as const })),
    });
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ConflictException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
  });

  it("a failed refund-recovery lookup (503) never marks the payment REFUNDED and leaks nothing", async () => {
    const env = buildEnv({
      lookupRefund: jest
        .fn()
        .mockRejectedValue(new ServiceUnavailableException("Razorpay refund reconciliation lookup failed. Refund not confirmed.")),
    });
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    await expect(env.service.refund(1, staff)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
  });

  it("a REFUNDED retry (idempotent) performs NO provider calls â€” not even the recovery lookup", async () => {
    const env = buildEnv();
    seedPayment(env, {
      ...SUCCEEDED_PAYMENT,
      status: PaymentStatus.REFUNDED,
      providerRefundId: "rfnd_done_1",
      refundedAt: new Date(),
      refundAmount: D("180.00"),
      refundCurrency: "INR",
    });

    const payment = await env.service.refund(1, staff);

    expect(payment.status).toBe(PaymentStatus.REFUNDED);
    expect(payment.providerRefundId).toBe("rfnd_done_1");
    expect(env.gateway.lookupRefund).not.toHaveBeenCalled();
    expect(env.gateway.createRefund).not.toHaveBeenCalled();
  });

  it("concurrent refund requests perform exactly ONE recovery lookup and ONE external refund (single-flight)", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    const [a, b] = await Promise.all([env.service.refund(1, staff), env.service.refund(1, admin)]);

    expect(env.gateway.lookupRefund).toHaveBeenCalledTimes(1);
    expect(env.gateway.createRefund).toHaveBeenCalledTimes(1);
    expect(a.status).toBe(PaymentStatus.REFUNDED);
    expect(b.status).toBe(PaymentStatus.REFUNDED);
  });

  it("the refund write is scoped to the payments table â€” invoice / OrderItem / snapshot state is untouched", async () => {
    const env = buildEnv();
    seedPayment(env, { ...SUCCEEDED_PAYMENT });

    await env.service.refund(1, staff);

    expect(env.prisma.payment.updateMany).toHaveBeenCalledTimes(1);
    expect(env.prisma.order.update).not.toHaveBeenCalled();
    expect(env.prisma.inventoryBatch.update).not.toHaveBeenCalled();
    expect(env.prisma.stockMovement.create).not.toHaveBeenCalled();
    const record = env.prisma.__fixtures.payments[0];
    expect(record.status).toBe(PaymentStatus.REFUNDED);
    expect(record.providerRefundId).toBeTruthy();
  });
});

describe("PaymentsService â€” webhook (POST /api/payments/webhook/razorpay)", () => {
  const rzOrder = "order_mock_1";
  const rzPay = "pay_web_1";

  it("marks the payment SUCCEEDED for a signature-valid, amount-exact payment.captured event", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });

    const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    expect(result).toMatchObject({ received: true, handled: true, event: "payment.captured" });
    const record = env.prisma.__fixtures.payments[0];
    expect(record.status).toBe(PaymentStatus.SUCCEEDED);
    expect(record.provider).toBe(PaymentProvider.RAZORPAY);
    expect(record.providerPaymentId).toBe(rzPay);
  });

  it("marks the payment FAILED for a payment.failed event", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.failed", payload: { payment: failedEntity(rzPay, rzOrder) } });

    const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    expect(result).toMatchObject({ received: true, handled: true, event: "payment.failed" });
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.FAILED);
    expect(env.prisma.__fixtures.payments[0].providerPaymentId).toBe(rzPay);
    expect(env.prisma.__fixtures.payments[0].status).not.toBe(PaymentStatus.SUCCEEDED);
    // The payment flow never touches stock or order status â€” a FAILED payment
    // leaves the order exactly as it was (deduction already happened at create).
    expect(env.prisma.inventoryBatch.update).not.toHaveBeenCalled();
    expect(env.prisma.stockMovement.create).not.toHaveBeenCalled();
    expect(env.prisma.order.update).not.toHaveBeenCalled();
  });

  it("rejects an invalid signature with 401 before touching anything", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });

    await expect(env.service.handleWebhook(Buffer.from(body), "not-a-real-signature")).rejects.toBeInstanceOf(UnauthorizedException);
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });

  it("rejects a MISSING webhook signature with 401", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });

    await expect(env.service.handleWebhook(Buffer.from(body), undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });

  it("rejects an empty webhook body with 400", async () => {
    const env = buildEnv();
    await expect(env.service.handleWebhook(Buffer.from(""), webhookSign(""))).rejects.toBeInstanceOf(BadRequestException);
    await expect(env.service.handleWebhook(undefined, webhookSign("x"))).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects malformed JSON with 400 even when the signature is valid", async () => {
    const env = buildEnv();
    const body = "{ this is not json ";
    await expect(env.service.handleWebhook(Buffer.from(body), webhookSign(body))).rejects.toBeInstanceOf(BadRequestException);
  });

  it("ACKs an unknown Razorpay order without fabricating anything", async () => {
    const env = buildEnv();
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, "order_NOT_OURS", 18000) } });

    const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    expect(result).toMatchObject({ received: true, handled: false });
    expect(env.prisma.__fixtures.payments).toHaveLength(0);
  });

  it("ACks a duplicate payment.captured delivery as a no-op â€” the payment stays SUCCEEDED once", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });
    const sig = webhookSign(body);

    await env.service.handleWebhook(Buffer.from(body), sig);
    await env.service.handleWebhook(Buffer.from(body), sig);

    const record = env.prisma.__fixtures.payments[0];
    expect(record.status).toBe(PaymentStatus.SUCCEEDED);
    expect(record.providerPaymentId).toBe(rzPay);
    // No inventory was ever touched by the webhook â€” deduction already happened at order creation.
    expect(env.prisma.inventoryBatch.update).not.toHaveBeenCalled();
    expect(env.prisma.stockMovement.create).not.toHaveBeenCalled();
    expect(env.prisma.order.update).not.toHaveBeenCalled();
  });

  it("notifies PAYMENT_SUCCESSFUL exactly once for the winning capture - never on a replayed duplicate delivery", async () => {
    const notify = jest.fn();
    const env = buildEnv({ notifications: { notifyReferenceSafely: notify } });
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });
    const sig = webhookSign(body);

    await env.service.handleWebhook(Buffer.from(body), sig);
    await env.service.handleWebhook(Buffer.from(body), sig);

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      NotificationReferenceType.ORDER,
      1,
      NotificationEventType.PAYMENT_SUCCESSFUL,
    );
  });

  it("does NOT notify when a captured event finds an already-SUCCEEDED payment (late/replayed delivery)", async () => {
    const notify = jest.fn();
    const env = buildEnv({ notifications: { notifyReferenceSafely: notify } });
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.SUCCEEDED, providerPaymentId: rzPay });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });

    await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.SUCCEEDED);
    expect(notify).not.toHaveBeenCalled();
  });

  it("leaves an already-SUCCEEDED payment untouched on a replayed captured event (out-of-order safe)", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.SUCCEEDED, providerPaymentId: rzPay });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });

    await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    const record = env.prisma.__fixtures.payments[0];
    expect(record.status).toBe(PaymentStatus.SUCCEEDED);
    expect(record.providerPaymentId).toBe(rzPay);
  });

  it("never promotes a FAILED payment to SUCCEEDED via a late captured event", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.FAILED, providerPaymentId: "pay_failed_1" });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18000) } });

    const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.FAILED);
    // Acknowledged so Razorpay does not retry, but never fabricated as success.
    expect(result.handled).toBe(true);
    expect(env.prisma.__fixtures.payments[0].providerPaymentId).toBe("pay_failed_1");
  });

  it("does NOT mark SUCCEEDED when the captured amount mismatches the authoritative amount", async () => {
    const env = buildEnv();
    seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: capturedEntity(rzPay, rzOrder, 18099) } });

    const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));

    expect(result).toMatchObject({ received: true, handled: false, reason: "amount-mismatch" });
    expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
  });

  it("does NOT mark SUCCEEDED for a foreign currency or an uncaptured payment", async () => {
    for (const entity of [
      capturedEntity(rzPay, rzOrder, 18000, "USD"),
      { entity: { id: rzPay, order_id: rzOrder, amount: 18000, currency: "INR", captured: false } },
    ]) {
      const env = buildEnv();
      seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });
      const body = JSON.stringify({ event: "payment.captured", payload: { payment: entity } });

      const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));
      expect(result.handled).toBe(false);
      expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
    }
  });

  it("ignores events with no payment entity (test events, order events) without mutation", async () => {
    for (const body of [
      JSON.stringify({ event: "order.paid", payload: {} }),
      JSON.stringify({ event: "payment.captured", payload: { payment: {} } }),
      JSON.stringify({ event: "payment.captured" }),
    ]) {
      const env = buildEnv();
      seedPayment(env, { provider: PaymentProvider.RAZORPAY, providerOrderId: rzOrder, status: PaymentStatus.PENDING });

      const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));
      expect(result.handled).toBe(false);
      expect(env.prisma.__fixtures.payments[0].status).toBe(PaymentStatus.PENDING);
    }
  });

  it("ignores events whose order id is not a Razorpay order (malformed / signed-but-not-ours)", async () => {
    const entity = capturedEntity(rzPay, "random-string", 18000);
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: entity } });
    const env = buildEnv();

    const result = await env.service.handleWebhook(Buffer.from(body), webhookSign(body));
    expect(result.handled).toBe(false);
    expect(env.prisma.__fixtures.payments).toHaveLength(0);
  });
});

describe("PaymentsService â€” authorization metadata", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PaymentsController } = require("./payments.controller");
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { RazorpayWebhookController } = require("./razorpay-webhook.controller");

  it("every customer route is guarded by JwtAuthGuard + RolesGuard (unauthenticated stays 401)", () => {
    const guards = Reflect.getMetadata("__guards__", PaymentsController) as Function[];
    expect(guards).toHaveLength(2);
    // Pin the ACTUAL guard classes, not just "two guards" â€” the JWT guard is
    // what turns an unauthenticated request into a 401 before roles are read.
    expect(guards[0]?.name).toBe("JwtAuthGuard");
    expect(guards[1]?.name).toBe("RolesGuard");
  });

  it("POST initiate payment is CUSTOMER-only â€” STAFF/ADMIN are blocked by RolesGuard (403)", () => {
    const roles = Reflect.getMetadata("roles", PaymentsController.prototype.initiate) as string[];
    expect(roles).toEqual(["CUSTOMER"]);
    expect(roles).not.toContain("STAFF");
    expect(roles).not.toContain("ADMIN");
  });

  it("POST verify payment is CUSTOMER-only â€” customers cannot be out-run by staff/admin", () => {
    const roles = Reflect.getMetadata("roles", PaymentsController.prototype.verifyPayment) as string[];
    expect(roles).toEqual(["CUSTOMER"]);
  });

  it("GET payment is open to CUSTOMER (own), STAFF, and ADMIN", () => {
    const roles = Reflect.getMetadata("roles", PaymentsController.prototype.findPayment) as string[];
    expect(roles).toEqual(["CUSTOMER", "STAFF", "ADMIN"]);
  });

  it("POST refund payment is STAFF/ADMIN-only â€” a CUSTOMER is blocked by RolesGuard (403), unauthenticated stays 401", () => {
    const roles = Reflect.getMetadata("roles", PaymentsController.prototype.refundPayment) as string[];
    expect(roles).toEqual(["STAFF", "ADMIN"]);
    expect(roles).not.toContain("CUSTOMER");
  });

  it("the webhook controller has NO JWT guard â€” authenticity is the webhook signature alone", () => {
    const guards = Reflect.getMetadata("__guards__", RazorpayWebhookController) as Function[];
    expect(guards ?? []).toHaveLength(0);
  });
});

describe("InitiatePaymentDto â€” empty request contract blocking client payment fields", () => {
  const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

  it("accepts an empty body â€” the intent can be created with no payload (201)", async () => {
    const dto = plainToInstance(InitiatePaymentDto, {});
    const errors = await validate(dto, PIPE);
    expect(errors).toHaveLength(0);
  });

  it("rejects a client-supplied payment amount â€” { amount: '0.01' } â†’ 400 (unknown property)", async () => {
    const dto = plainToInstance(InitiatePaymentDto, { amount: "0.01" });
    const errors = await validate(dto, PIPE);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].constraints?.whitelistValidation).toBeDefined();
  });

  it("rejects a client-supplied payment status â€” { status: 'SUCCEEDED' } â†’ 400", async () => {
    const dto = plainToInstance(InitiatePaymentDto, { status: "SUCCEEDED" });
    const errors = await validate(dto, PIPE);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].constraints?.whitelistValidation).toBeDefined();
  });

  it("rejects any attempt to set the payment to SUCCEEDED/COMPLETED via paymentStatus â†’ 400", async () => {
    for (const payload of [{ paymentStatus: "SUCCEEDED" }, { paymentStatus: "COMPLETED" }]) {
      const dto = plainToInstance(InitiatePaymentDto, payload);
      const errors = await validate(dto, PIPE);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].constraints?.whitelistValidation).toBeDefined();
    }
  });

  it("rejects any other client payment fields â€” subtotal, finalPrice, cartTotal, provider, totals â†’ 400", async () => {
    for (const payload of [
      { subtotal: "1.00" },
      { finalPrice: "1.00" },
      { cartTotal: 1 },
      { provider: "MANUAL" },
      { total: 0 },
      { paymentProvider: "razorpay" },
      { razorpayOrderId: "order_x" },
      { razorpayPaymentId: "pay_x" },
      { providerOrderId: "order_x" },
      { providerPaymentId: "pay_x" },
      { currency: "USD" },
    ]) {
      const dto = plainToInstance(InitiatePaymentDto, payload);
      const errors = await validate(dto, PIPE);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].constraints?.whitelistValidation).toBeDefined();
    }
  });

  it("the contract declares nothing the service can read â€” the write is built from server values only", () => {
    const dto = new InitiatePaymentDto();
    expect(Object.keys(dto as object).filter((k) => !k.startsWith("_"))).toHaveLength(0);
  });
});

describe("VerifyPaymentDto â€” checkout response contract with NO client authority fields", () => {
  const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

  it("accepts exactly the three Razorpay Checkout callback fields", async () => {
    const dto = plainToInstance(VerifyPaymentDto, {
      razorpayOrderId: "order_x",
      razorpayPaymentId: "pay_x",
      razorpaySignature: "abc",
    });
    const errors = await validate(dto, PIPE);
    expect(errors).toHaveLength(0);
  });

  it("rejects a missing signature field", async () => {
    const dto = plainToInstance(VerifyPaymentDto, {
      razorpayOrderId: "order_x",
      razorpayPaymentId: "pay_x",
    });
    const errors = await validate(dto, PIPE);
    expect(errors.length).toBeGreaterThan(0);
  });

  it("rejects a missing or empty razorpayOrderId / razorpayPaymentId â€” the association must be real", async () => {
    for (const payload of [
      { razorpayPaymentId: "pay_x", razorpaySignature: "abc" },
      { razorpayOrderId: "order_x", razorpaySignature: "abc" },
      { razorpayOrderId: "", razorpayPaymentId: "pay_x", razorpaySignature: "abc" },
      { razorpayOrderId: "order_x", razorpayPaymentId: "", razorpaySignature: "abc" },
      { razorpayOrderId: "order_x", razorpayPaymentId: "pay_x", razorpaySignature: "" },
    ]) {
      const dto = plainToInstance(VerifyPaymentDto, payload);
      const errors = await validate(dto, PIPE);
      expect(errors.length).toBeGreaterThan(0);
    }
  });

  it("rejects any client attempt to attach an amount, status, or provider â†’ 400", async () => {
    for (const extra of [
      { amount: "0.01" },
      { status: "SUCCEEDED" },
      { paid: true },
      { provider: "RAZORPAY" },
      { currency: "INR" },
    ]) {
      const dto = plainToInstance(VerifyPaymentDto, {
        razorpayOrderId: "order_x",
        razorpayPaymentId: "pay_x",
        razorpaySignature: "abc",
        ...extra,
      });
      const errors = await validate(dto, PIPE);
      expect(errors.length).toBeGreaterThan(0);
    }
  });
});

describe("RefundPaymentDto â€” empty full-refund contract with NO client authority fields", () => {
  const PIPE = { whitelist: true, forbidNonWhitelisted: true } as const;

  it("accepts an empty body â€” the refund amount is always the server-derived full amount", async () => {
    const dto = plainToInstance(RefundPaymentDto, {});
    const errors = await validate(dto, PIPE);
    expect(errors).toHaveLength(0);
  });

  it("rejects a client-supplied refund amount â€” { amount: '5.00' } â†’ 400 (the amount is never client-influenced)", async () => {
    for (const payload of [
      { amount: "5.00" },
      { refundAmount: 5 },
      { amountPaise: 500 },
      { partial: true },
    ]) {
      const dto = plainToInstance(RefundPaymentDto, payload);
      const errors = await validate(dto, PIPE);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].constraints?.whitelistValidation).toBeDefined();
    }
  });

  it("rejects a client-supplied status/provider/notes â€” nothing can influence the refund write", async () => {
    for (const extra of [
      { status: "REFUNDED" },
      { provider: "MANUAL" },
      { notes: "please refund" },
      { paymentStatus: "REFUNDED" },
    ]) {
      const dto = plainToInstance(RefundPaymentDto, extra);
      const errors = await validate(dto, PIPE);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0].constraints?.whitelistValidation).toBeDefined();
    }
  });
});