import { createHmac, timingSafeEqual } from "crypto";

/**
 * Razorpay signature verification (Phase 4.2) — the OFFICIAL mechanisms,
 * implemented with Node crypto so every path is unit-testable without the SDK.
 *
 * Payment verification (checkout handler → POST .../payment/verify):
 *   generated_signature = hmac_sha256( order_id + "|" + payment_id, key_secret )   // HEX
 *   = razorpay_signature → payment is authentic.
 *
 * Webhook verification:
 *   generated_signature = hmac_sha256( RAW webhook request body, webhook_secret )
 *   = X-Razorpay-Signature → webhook is authentic.
 *   Razorpay's current docs describe the webhook signature as a HEX digest;
 *   the historical SDKs emitted base64. Both candidates are accepted here by
 *   constant-time comparison — each must still equal a valid HMAC output for
 *   THIS exact raw body + secret, so nothing is weakened.
 *
 * Both comparisons use crypto.timingSafeEqual (constant-time), never `===`.
 *
 * This module NEVER logs a signature, secret, or raw body.
 */

export interface PaymentSignatureInput {
  orderId: string;
  paymentId: string;
  signature: string | undefined;
  keySecret: string | undefined;
}

/** True only when `signature` equals HMAC-SHA256(order_id|payment_id, key_secret) hex. */
export function verifyPaymentSignature({
  orderId,
  paymentId,
  signature,
  keySecret,
}: PaymentSignatureInput): boolean {
  if (!keySecret || !orderId || !paymentId || !signature) {
    return false;
  }
  const expected = createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return secureEqual(expected, signature);
}

export interface WebhookSignatureInput {
  rawBody: Buffer | string | undefined;
  signature: string | undefined;
  webhookSecret: string | undefined;
}

/** True only when `signature` is a valid HMAC-SHA256 of the RAW body. */
export function verifyWebhookSignature({
  rawBody,
  signature,
  webhookSecret,
}: WebhookSignatureInput): boolean {
  if (!webhookSecret || !rawBody || !signature) {
    return false;
  }
  if (rawBody.toString().length === 0) {
    return false;
  }
  const message = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  const digest = createHmac("sha256", webhookSecret).update(message).digest();
  // Accept hex (current docs) OR base64 (legacy SDK convention). Either way
  // `signature` must be the exact HMAC of this raw body + secret.
  const hex = secureEqual(digest.toString("hex"), signature);
  const base64 = secureEqual(digest.toString("base64"), signature);
  return hex || base64;
}

/**
 * Constant-time string equality. Length mismatch returns false immediately
 * (length is not secret); equal-length payloads are compared with
 * timingSafeEqual, which does not short-circuit on the first difference.
 */
export function secureEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a ?? "");
  const bb = Buffer.from(b ?? "");
  if (ba.length !== bb.length) {
    return false;
  }
  return timingSafeEqual(ba, bb);
}