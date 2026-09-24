import { apiClient } from "./api-client";
import type { Payment, PaymentRegisterQuery, PaymentRegisterResponse, RazorpayCheckoutResponse } from "@/types/payment";

/**
 * Payment API (Phase 4.2 — Razorpay gateway).
 *
 * SAFETY RULES wired in here:
 *   - The frontend NEVER computes or sends an amount/currency/status/provider.
 *     `initiateOrderPayment` sends an empty body; the backend derives the
 *     amount from the authoritative Order.subtotal.
 *   - The frontend NEVER trusts the Razorpay checkout's "success" by itself —
 *     the handler's three fields are posted to the backend, which verifies the
 *     signature server-side. The UI then refetches the SERVER state.
 *   - Only the public key id is exposed to the browser (inside `checkout`).
 *     RAZORPAY_KEY_SECRET / RAZORPAY_WEBHOOK_SECRET never reach the client.
 */

/** GET /api/orders/:id/payment — returns the real record, or null when no
 *  payment exists for the order (404). Never fabricates a payment state. */
export async function getOrderPayment(orderId: number): Promise<Payment | null> {
  try {
    const { data } = await apiClient.get<Payment>(`/orders/${encodeURIComponent(String(orderId))}/payment`);
    return data;
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
    if (status === 404) return null;
    throw err;
  }
}

/** POST /api/orders/:id/payment — idempotently create/return the single
 *  payment intent for an order. Send NO body: the amount is derived
 *  server-side from the order's authoritative subtotal. Only valid for a
 *  PENDING order owned by the authenticated customer. */
export async function initiateOrderPayment(orderId: number): Promise<Payment> {
  const { data } = await apiClient.post<Payment>(`/orders/${encodeURIComponent(String(orderId))}/payment`);
  return data;
}

/** POST /api/orders/:id/payment/verify — send the three Razorpay Checkout
 *  callback fields for server-side signature verification. The backend only
 *  marks the payment SUCCEEDED after the HMAC-SHA256 signature verifies for
 *  THIS payment's order; on any failure it returns 400 and nothing is
 *  fabricated. `checkout` on the response is null once the payment is terminal. */
export async function verifyOrderPayment(
  orderId: number,
  response: RazorpayCheckoutResponse,
): Promise<Payment> {
  const { data } = await apiClient.post<Payment>(
    `/orders/${encodeURIComponent(String(orderId))}/payment/verify`,
    response,
  );
  return data;
}

/** POST /api/orders/:id/payment/refund — full refund of a SUCCEEDED Razorpay
 *  payment (STAFF/ADMIN only). Send NO body fields: the amount is derived
 *  server-side from the authoritative Payment.amount, never from the client.
 *  The backend returns the authoritative payment, which the UI then refetches. */
export async function refundOrderPayment(orderId: number): Promise<Payment> {
  const { data } = await apiClient.post<Payment>(`/orders/${encodeURIComponent(String(orderId))}/payment/refund`, {});
  return data;
}

/** Human-safe message for a refund API error (never leaks secrets). */
export function refundError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response;
  const code = status?.status;
  if (code === 401) return "Your session has expired. Please sign in again.";
  if (code === 403) return "You do not have permission to refund payments.";
  if (code === 404) return "No payment was found for this order.";
  if (code === 409) return "This payment is no longer refundable — refreshing its current state.";
  if (code === 503) return "Refunds are temporarily unavailable — please try again shortly.";
  if (code === 400) return "This payment cannot be refunded right now. Refresh and try again.";
  return "Could not load payment information. Please try again.";
}

/** Human-safe message for a payment API error (never leaks secrets). */
export function paymentError(err: unknown): string {
  const status = (err as { response?: { status?: number; data?: { message?: string | string[] } } } | undefined)?.response;
  const code = status?.status;
  if (code === 409) return "This order is no longer payable — refresh to see its current state.";
  if (code === 404) return "No payment was found for this order.";
  if (code === 401) return "You are not signed in. Sign in to pay.";
  if (code === 403) return "You do not have permission to pay for this order.";
  if (code === 503) return "Payments are temporarily unavailable — please try again shortly.";
  const message = status?.data?.message;
  if (Array.isArray(message) && message.length > 0) return message[0];
  if (typeof message === "string" && message.length > 0) {
    return message.length > 140 ? `${message.slice(0, 140)}…` : message;
  }
  return "The payment could not be completed. Please try again.";
}

/**
 * GET /api/payments — the STAFF/ADMIN payment/refund reconciliation register
 * (Phase 5.11). READ-ONLY, server-side paginated with safe filters (status,
 * provider, order id, payment id, date range). Rows are the customer-safe
 * payment shape without any checkout info. CUSTOMER → 403, unauthenticated →
 * 401 (surfaced by the apiClient interceptor).
 */
export async function fetchPaymentRegister(
  query: PaymentRegisterQuery,
): Promise<PaymentRegisterResponse> {
  const { data } = await apiClient.get<PaymentRegisterResponse>("/payments", { params: query });
  return data;
}

/** Human-safe message for a payment-register error (never leaks details). */
export function paymentRegisterError(err: unknown): string {
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "The payment register is only available to staff or admin accounts.";
  return "Could not load the payment register. Please try again.";
}