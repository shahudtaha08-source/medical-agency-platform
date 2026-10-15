import { createHmac } from "crypto";
import {
  secureEqual,
  verifyPaymentSignature,
  verifyWebhookSignature,
} from "./razorpay-signature";

/**
 * Phase 4.2 signature verification unit tests.
 *
 * Signatures are produced the OFFICIAL way (HMAC-SHA256) so these tests prove
 * the verifier accepts genuine Razorpay signatures and rejects forgeries,
 * mismatched ids, missing fields, and wrong encodings — always constant-time.
 */

const KEY_SECRET = "test_key_secret";
const WEBHOOK_SECRET = "test_webhook_secret";

const hmac = (secret: string, data: string | Buffer) =>
  createHmac("sha256", secret).update(data).digest("hex");

describe("verifyPaymentSignature — Razorpay Checkout callback (order_id|payment_id)", () => {
  const orderId = "order_9A33XWu170gUtm";
  const paymentId = "pay_29QQoUBi66xm2f";

  it("accepts a genuine signature", () => {
    const signature = hmac(KEY_SECRET, `${orderId}|${paymentId}`);
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature, keySecret: KEY_SECRET }),
    ).toBe(true);
  });

  it("rejects a forged signature", () => {
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature: "deadbeef", keySecret: KEY_SECRET }),
    ).toBe(false);
  });

  it("rejects when the signature header is missing", () => {
    const signature = hmac(KEY_SECRET, `${orderId}|${paymentId}`);
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature: undefined, keySecret: KEY_SECRET }),
    ).toBe(false);
  });

  it("rejects when the key secret is missing (unconfigured server)", () => {
    const signature = hmac(KEY_SECRET, `${orderId}|${paymentId}`);
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature, keySecret: "" }),
    ).toBe(false);
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature, keySecret: undefined }),
    ).toBe(false);
  });

  it("rejects a signature computed over a DIFFERENT payment id", () => {
    const signature = hmac(KEY_SECRET, `${orderId}|pay_someone_else`);
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature, keySecret: KEY_SECRET }),
    ).toBe(false);
  });

  it("rejects a signature computed over a DIFFERENT order id", () => {
    const signature = hmac(KEY_SECRET, `order_other|${paymentId}`);
    expect(
      verifyPaymentSignature({ orderId, paymentId, signature, keySecret: KEY_SECRET }),
    ).toBe(false);
  });

  it("rejects when required fields are absent", () => {
    const signature = hmac(KEY_SECRET, `${orderId}|${paymentId}`);
    expect(verifyPaymentSignature({ orderId: "", paymentId, signature, keySecret: KEY_SECRET })).toBe(false);
    expect(verifyPaymentSignature({ orderId, paymentId: "", signature, keySecret: KEY_SECRET })).toBe(false);
  });
});

describe("verifyWebhookSignature — raw webhook body", () => {
  const body = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_1", order_id: "order_1", amount: 10050, currency: "INR" } } },
  });

  it("accepts the documented HEX signature over the exact raw body", () => {
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(body), signature: hmac(WEBHOOK_SECRET, body), webhookSecret: WEBHOOK_SECRET }),
    ).toBe(true);
  });

  it("accepts the legacy BASE64 signature convention", () => {
    const base64 = createHmac("sha256", WEBHOOK_SECRET).update(body).digest("base64");
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(body), signature: base64, webhookSecret: WEBHOOK_SECRET }),
    ).toBe(true);
  });

  it("rejects a forged signature", () => {
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(body), signature: "forged", webhookSecret: WEBHOOK_SECRET }),
    ).toBe(false);
  });

  it("rejects a missing signature header", () => {
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(body), signature: undefined, webhookSecret: WEBHOOK_SECRET }),
    ).toBe(false);
  });

  it("rejects an empty raw body", () => {
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(""), signature: hmac(WEBHOOK_SECRET, ""), webhookSecret: WEBHOOK_SECRET }),
    ).toBe(false);
  });

  it("rejects a missing webhook secret", () => {
    const hex = hmac(WEBHOOK_SECRET, body);
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(body), signature: hex, webhookSecret: "" }),
    ).toBe(false);
  });

  it("rejects a signature over a DIFFERENT body — a valid HMAC of other bytes is not this event", () => {
    const other = JSON.stringify({ event: "payment.failed" });
    const signature = hmac(WEBHOOK_SECRET, other);
    expect(
      verifyWebhookSignature({ rawBody: Buffer.from(body), signature, webhookSecret: WEBHOOK_SECRET }),
    ).toBe(false);
  });
});

describe("secureEqual — constant-time comparison", () => {
  it("compares equal strings as equal", () => {
    expect(secureEqual("abcdef", "abcdef")).toBe(true);
  });

  it("rejects same-length differing strings", () => {
    expect(secureEqual("abcdef", "abcdzz")).toBe(false);
  });

  it("rejects length-mismatched strings immediately", () => {
    expect(secureEqual("abc", "abcdef")).toBe(false);
  });

  it("rejects empty vs non-empty", () => {
    expect(secureEqual("", "a")).toBe(false);
    expect(secureEqual("", "")).toBe(true);
  });
});