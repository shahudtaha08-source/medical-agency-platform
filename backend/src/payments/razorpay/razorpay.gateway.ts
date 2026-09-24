import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Razorpay from "razorpay";

/**
 * Razorpay gateway adapter (Phase 4.2 + 4.2A).
 *
 * The ONLY place the official `razorpay` SDK touches the backend. Everything
 * from here up deals with plain, strict shapes so a Razorpay API drift can
 * never silently change billing semantics.
 *
 * IDEMPOTENCY: the Razorpay Orders API treats `receipt` as a server-side
 * idempotency key — a second create call with the same receipt is rejected
 * (HTTP 400 "An order with the same `receipt` value has already been
 * created"). Because PaymentsService always passes the deterministic receipt
 * `ORDER-<orderId>`, a retry that reached Razorpay but lost its DB commit
 * (process crash) is healed here by recovering the pre-existing order via
 * GET /v1/orders?receipt=... instead of failing — one external Razorpay order
 * per logical payment, never two.
 *
 * REFUND RECOVERY (Phase 5.8): Razorpay's refund endpoint still has NO
 * server-side idempotency key, but the provider DOES expose a deterministic
 * recovery read — GET /v1/payments/:id/refunds (`payments.fetchMultipleRefund`
 * in the v2 SDK). The gateway therefore performs that lookup DURING a refund
 * (see `lookupRefund`): if an external refund already exists for the payment
 * (the crash-window case where a previous attempt reached Razorpay but lost
 * its DB commit), the service adopts that refund instead of creating a second
 * one. Exactly-once external execution is NOT claimed in the residual window
 * where a refund is created but both its response AND the follow-up lookup
 * are lost — documented in PaymentsService.refund.
 *
 * SECURITY BOUNDARIES:
 *   - Credentials come from the server-side ConfigService (RAZORPAY_KEY_ID /
 *     RAZORPAY_KEY_SECRET) — never from the request, never hardcoded, never
 *     returned to the frontend. key_id IS safe to expose to checkout; the
 *     secret is never serialized anywhere in a response.
 *   - If the server is not configured, we fail fast with a clear 503 instead
 *     of attempting a request with empty credentials.
 *   - A recovered order is only reused when its amount and currency EXACTLY
 *     match the server-authoritative payment amount — a different-amount
 *     order is never adopted.
 *   - No secret, authorization header, or response body is ever logged.
 */

export interface RazorpayCreateOrderInput {
  /** Server-derived amount in the smallest currency unit (paise for INR). */
  amountPaise: number;
  currency: string;
  receipt: string;
  notes: Record<string, string>;
}

export interface RazorpayCreatedOrder {
  id: string;
  amount: number;
  currency: string;
}

/** Full-refund request — paymentId + amount only. The amount is the
 *  server-authoritative Payment.amount converted to paise, never client input. */
export interface RazorpayRefundInput {
  paymentId: string;
  amountPaise: number;
}

/** A confirmed Razorpay refund entity (id starts with `rfnd_`). */
export interface RazorpayRefund {
  id: string;
  amount: number;
  currency: string;
}

/** Refund-recovery lookup — ask the provider whether an external refund
 *  already exists for this payment before creating a new one. */
export interface RazorpayRefundLookupInput {
  /** The captured Razorpay payment id (`pay_*`) stored on the Payment row. */
  paymentId: string;
  /** The server-authoritative full-refund amount in paise. */
  amountPaise: number;
}

/** Result of a provider refund lookup.
 *  - `{ found: true }`  — the payment already has EXACTLY the full refund we
 *    are authorised to record; the caller adopts `refund` and must NOT create
 *    a second one.
 *  - `{ found: false, reason: "none" }` — no refund exists for the payment; a
 *    fresh refund may be created.
 *  - `{ found: false, reason: "mismatch" }` — refund(s) exist but none is the
 *    exact full-amount INR refund we are authorised to record. The caller must
 *    NOT create another refund (fail closed); this is a reconciliation issue. */
export type RazorpayRefundLookupResult =
  | { found: true; refund: RazorpayRefund }
  | { found: false; reason: "none" | "mismatch" };

interface RazorpayOrderResponse {
  id?: unknown;
  amount?: unknown;
  currency?: unknown;
  receipt?: unknown;
}

interface RazorpayRefundResponse {
  id?: unknown;
  amount?: unknown;
  currency?: unknown;
}

interface RazorpayRefundListResponse {
  items?: unknown;
}

interface RazorpayOrderListResponse {
  items?: unknown;
}

@Injectable()
export class RazorpayGateway {
  private client: Razorpay | null = null;

  constructor(private readonly configService: ConfigService) {}

  private sdk(): Razorpay {
    if (this.client) {
      return this.client;
    }
    const keyId = this.configService.get<string>("razorpay.keyId", "");
    const keySecret = this.configService.get<string>("razorpay.keySecret", "");
    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException(
        "Razorpay is not configured on this server. Cannot process payments.",
      );
    }
    this.client = new Razorpay({ key_id: keyId, key_secret: keySecret });
    return this.client;
  }

  /**
   * Create a Razorpay order for the server-authoritative amount.
   *
   * The amount/currency/receipt passed here came from the Payment record
   * (derived from Order.subtotal) — no request field influences it. A fresh
   * Razorpay order is created ONLY when the payment row's provider_order_id
   * is still null (the single-Razorpay-order invariant lives in
   * PaymentsService.attachRazorpayOrder, which serializes initiation on the
   * order row). If Razorpay rejects the create because the same `receipt`
   * already exists, the pre-existing order is recovered and reused instead —
   * the provider-side idempotency key guarantees one external order.
   *
   * Any SDK-level failure surfaces as 503 (never a 500 or a leaked SDK body).
   */
  async createOrder(input: RazorpayCreateOrderInput): Promise<RazorpayCreatedOrder> {
    let raw: unknown;
    try {
      raw = await this.sdk().orders.create({
        amount: input.amountPaise,
        currency: input.currency,
        receipt: input.receipt,
        notes: input.notes,
      });
    } catch (err) {
      if (!this.isDuplicateReceiptError(err)) {
        throw new ServiceUnavailableException("Razorpay order creation failed");
      }
      // Heal the crash window: the order exists on Razorpay but was never
      // committed to a payment row. Recover it rather than creating a second.
      return this.recoverOrderByReceipt(input);
    }
    return this.normalizeOrder(raw, input.amountPaise, input.currency);
  }

  /**
   * Validate a Razorpay order response and pin it to the server-authoritative
   * amount/currency — a response that is not a real order id, or whose amount
   * or currency differs from what we asked for, is never adopted.
   */
  private normalizeOrder(
    raw: unknown,
    amountPaise: number,
    currency: string,
  ): RazorpayCreatedOrder {
    const candidate = raw as RazorpayOrderResponse | undefined;
    if (!candidate) {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected order response. Payment not initiated.",
      );
    }
    const id = candidate?.id;
    if (typeof id !== "string" || !id.startsWith("order_")) {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected order response. Payment not initiated.",
      );
    }
    if (Number(candidate.amount) !== amountPaise || candidate.currency !== currency) {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected order amount or currency. Payment not initiated.",
      );
    }
    return { id, amount: amountPaise, currency };
  }

  /**
   * Recover the existing Razorpay order for the deterministic receipt
   * (`ORDER-<orderId>`) after a create was rejected as a duplicate. Matches by
   * the exact receipt; refuses to adopt an order whose amount/currency differs.
   */
  private async recoverOrderByReceipt(input: RazorpayCreateOrderInput): Promise<RazorpayCreatedOrder> {
    let raw: RazorpayOrderListResponse;
    try {
      raw = (await this.sdk().orders.all({
        receipt: input.receipt,
      })) as RazorpayOrderListResponse;
    } catch {
      throw new ServiceUnavailableException(
        "Razorpay order creation failed. Unable to recover the pending order.",
      );
    }
    const items = Array.isArray(raw.items) ? (raw.items as RazorpayOrderResponse[]) : [];
    const match = items.find((it) => it?.receipt === input.receipt);
    if (!match) {
      throw new ServiceUnavailableException(
        "Razorpay order creation failed. Unable to recover the pending order.",
      );
    }
    return this.normalizeOrder(match, input.amountPaise, input.currency);
  }

  /**
   * True when the SDK threw Razorpay's documented duplicate-receipt rejection:
   * HTTP 400 with an error description mentioning the `receipt` idempotency
   * key. (The v2 SDK rejects with a plain { statusCode, error } object, not
   * an Error — that shape is what we inspect here.)
   */
  private isDuplicateReceiptError(err: unknown): boolean {
    if (err === null || typeof err !== "object") {
      return false;
    }
    if ((err as { statusCode?: unknown }).statusCode !== 400) {
      return false;
    }
    const description = (err as { error?: { description?: unknown } }).error?.description;
    if (typeof description !== "string") {
      return false;
    }
    return /same.{0,40}receipt.{0,40}already been created/i.test(description);
  }

  /**
   * Full refund of the server-authoritative amount (Phase 4.3).
   *
   * The only caller is PaymentsService.refund, which has already: taken the
   * order-row FOR UPDATE lock, confirmed the payment is SUCCEEDED / RAZORPAY /
   * has a provider payment id, derived the amount from Payment.amount, AND
   * performed the Phase 5.8 recovery lookup (lookupRefund) so this create is
   * only reached when the provider reports no existing refund.
   * `payments.refund(paymentId, { amount })` is the official SDK method
   * (POST /v1/payments/:id/refund). Only `amount` is passed — the provider
   * decides the refund currency (the payment's currency).
   *
   * PROVIDER IDEMPOTENCY (honest): Razorpay's refund endpoint has NO documented
   * server-side idempotency key (unlike the Orders `receipt`). The gateway
   * therefore never claims exactly-once — the Phase 5.8 recovery lookup narrows
   * the crash window to "refund created, both the create response AND a
   * subsequent retry lookup are lost/invisible" (documented in PaymentsService).
   * The single-flight guarantee for CONCURRENT in-flight requests (one external
   * refund no matter how many callers race) comes from the order-row lock in
   * PaymentsService, not from this adapter. See the limitation note there.
   *
   * A confirmed refund must be a real refund entity whose amount EXACTLY
   * matches the server-authoritative amount and whose currency is INR; a
   * stray/garbled response is never accepted as success (the payment is NOT
   * marked REFUNDED). Any SDK-level failure surfaces as 503 — never a 500 and
   * never a leaked provider body.
   */
  async createRefund(input: RazorpayRefundInput): Promise<RazorpayRefund> {
    let raw: unknown;
    try {
      raw = await this.sdk().payments.refund(input.paymentId, {
        amount: input.amountPaise,
      });
    } catch {
      throw new ServiceUnavailableException("Razorpay refund failed");
    }
    return this.normalizeRefund(raw, input.amountPaise);
  }

  /**
   * Phase 5.8 — refund-recovery lookup (GET /v1/payments/:id/refunds via the
   * v2 SDK's `payments.fetchMultipleRefund`).
   *
   * Determines, BEFORE any refund is created, whether the provider already
   * holds an external refund for this payment. This is the deterministic
   * recovery read that closes the Phase 4.3 crash window described in
   * PaymentsService.refund(): a retry after a crash (external refund exists,
   * DB still SUCCEEDED) is recovered here and the pre-existing refund adopted
   * instead of issuing a second one.
   *
   * STRICT matching (never blindly adopted):
   *   - Only refund entities whose id looks like a real Razorpay refund
   *     (`rfnd_*`) are considered.
   *   - An exact match requires `amount == amountPaise` AND `currency == INR`
   *     — the payment is only refunded the authoritative full amount.
   *   - Any refund list that contains refunds but none that matches exactly is
   *     reported as `reason: "mismatch"` so the caller fails closed instead of
   *     issuing a second (possibly conflicting) refund.
   *
   * Any SDK-level failure surfaces as 503 (never a 500, never a leaked
   * provider body) — a lookup we cannot answer safely must not allow a blind
   * second create.
   */
  async lookupRefund(input: RazorpayRefundLookupInput): Promise<RazorpayRefundLookupResult> {
    let raw: RazorpayRefundListResponse;
    try {
      raw = (await this.sdk().payments.fetchMultipleRefund(input.paymentId, {
        count: 100,
      })) as RazorpayRefundListResponse;
    } catch {
      throw new ServiceUnavailableException(
        "Razorpay refund reconciliation lookup failed. Refund not confirmed.",
      );
    }
    const items = Array.isArray(raw?.items) ? (raw.items as RazorpayRefundResponse[]) : null;
    if (!items) {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected refund lookup response. Refund not confirmed.",
      );
    }
    const refunds = items.filter((it) => typeof it?.id === "string" && it.id.startsWith("rfnd_"));
    if (refunds.length === 0) {
      return { found: false, reason: "none" };
    }
    const match = refunds.find((it) => Number(it.amount) === input.amountPaise && it.currency === "INR");
    if (!match) {
      return { found: false, reason: "mismatch" };
    }
    return {
      found: true,
      refund: { id: match.id as string, amount: input.amountPaise, currency: "INR" },
    };
  }

  /**
   * Validate a Razorpay refund response and pin it to the server-authoritative
   * amount — a response that is not a real refund id, or whose amount or
   * currency differ from what was requested for the payment, is never adopted.
   * A raw provider body is never returned up the stack.
   */
  private normalizeRefund(raw: unknown, amountPaise: number): RazorpayRefund {
    const candidate = raw as RazorpayRefundResponse | undefined;
    if (!candidate) {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected refund response. Refund not confirmed.",
      );
    }
    const id = candidate?.id;
    if (typeof id !== "string" || !id.startsWith("rfnd_")) {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected refund response. Refund not confirmed.",
      );
    }
    if (Number(candidate.amount) !== amountPaise || candidate.currency !== "INR") {
      throw new ServiceUnavailableException(
        "Razorpay returned an unexpected refund amount or currency. Refund not confirmed.",
      );
    }
    return { id, amount: amountPaise, currency: "INR" };
  }
}