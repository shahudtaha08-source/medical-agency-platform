import type { RegisterMeta, RegisterQueryBase } from "./register";

/** Payment statuses are explicit and mirror the backend enum exactly. */
export type PaymentStatus = "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "CANCELLED" | "REFUNDED";

/**
 * Payment provider attached server-side. "MANUAL" is the pre-gateway
 * sentinel; "RAZORPAY" appears once the backend has attached a real Razorpay
 * order/payment. A value is only ever reported by the backend — never set by
 * the client.
 */
export type PaymentProvider = "MANUAL" | "RAZORPAY";

/**
 * Customer-safe checkout payload returned by the backend when the payment is
 * payable. Contains ONLY the public key id (never the key/webhook secrets),
 * the server-created Razorpay order id, and the server-derived amount in
 * paise. Everything here is server-authoritative; the frontend never sends an
 * amount or status.
 */
export interface CheckoutInfo {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
}

/**
 * Payment record returned by GET/POST /api/orders/:id/payment and
 * POST /api/orders/:id/payment/verify.
 *
 * REALITY RULE: `amount` is ALWAYS derived server-side from the order's
 * subtotal and never trusted from the client. `providerPaymentId` /
 * `providerOrderId` are null until a real gateway attaches them. Nothing in
 * this type is ever a fabricated success/transaction id. `checkout` is null
 * when the payment is not payable (terminal status / no attached order).
 *
 * REFUND RECONCILIATION (Phase 5.8): `providerRefundId` / `refundedAt` /
 * `refundAmount` / `refundCurrency` are the staff/admin reconciliation facts
 * recorded when a SUCCEEDED payment is fully refunded. They are null for any
 * non-refunded payment and contain no credentials or signatures.
 */
export interface Payment {
  paymentId: number;
  orderId: number;
  amount: string;
  currency: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  providerRefundId: string | null;
  refundedAt: string | null;
  refundAmount: string | null;
  refundCurrency: string | null;
  createdAt: string;
  updatedAt: string;
  checkout: CheckoutInfo | null;
}

/**
 * Exactly the three fields Razorpay Checkout returns in its success handler.
 * Sent back to the backend for server-side signature verification — the
 * backend derives the amount and the status itself; no amount/status field is
 * ever accepted.
 */
export interface RazorpayCheckoutResponse {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

/**
 * Payment/refund reconciliation register row — GET /api/payments
 * (STAFF/ADMIN only). Exactly the customer-safe payment shape WITHOUT any
 * checkout info (no public key id / Razorpay order / amount intent) so the
 * register can never be used to drive a checkout. Includes the Phase 5.8
 * refund reconciliation metadata: providerRefundId / refundedAt /
 * refundAmount / refundCurrency (null for non-refunded payments).
 */
export interface PaymentRegisterItem {
  paymentId: number;
  orderId: number;
  amount: string;
  currency: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  providerRefundId: string | null;
  refundedAt: string | null;
  refundAmount: string | null;
  refundCurrency: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Query params for the STAFF/ADMIN payment register. */
export interface PaymentRegisterQuery extends RegisterQueryBase {
  status?: PaymentStatus;
  provider?: PaymentProvider;
  orderId?: number;
  paymentId?: number;
}

/** GET /api/payments response (`data` + `meta`). */
export interface PaymentRegisterResponse {
  data: PaymentRegisterItem[];
  meta: RegisterMeta;
}