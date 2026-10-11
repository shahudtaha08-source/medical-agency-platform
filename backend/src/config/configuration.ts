/**
 * Upload ceiling for a supplier bill, in bytes.
 *
 * Exported as a constant because the multipart interceptor's `limits` option is
 * evaluated when the controller class is defined, long before dependency
 * injection has run, so the limit cannot be read off a provider there. Both the
 * config factory and the upload interceptor read this one value, which keeps
 * the 413 boundary and the storage-layer check from drifting apart.
 */
export const STOCK_RECEIPT_MAX_BYTES =
  parseInt(process.env.STOCK_RECEIPT_MAX_BYTES ?? String(15 * 1024 * 1024), 10);

export default () => ({
  port: parseInt(process.env.PORT ?? "4000", 10),
  nodeEnv: process.env.NODE_ENV ?? "development",
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  database: {
    url: process.env.DATABASE_URL,
  },
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN ?? "1d",
  },
  razorpay: {
    // Server-only credentials (Phase 4.2). NEVER exposed to the frontend.
    // key_id is public-safe (checkout needs it); key_secret and
    // webhook_secret never leave the backend.
    keyId: process.env.RAZORPAY_KEY_ID ?? "",
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? "",
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
  },
  // Phase 6 — supplier bill OCR. `TEXT` is the zero-dependency default that
  // reads a bill's own text layer. Set BILL_OCR_PROVIDER=HTTP_OCR plus
  // BILL_OCR_ENDPOINT to delegate the character recognition to any REST
  // document-AI service (Google Vision / Textract / Azure Document
  // Intelligence / self-hosted) without adding an SDK or any infrastructure to
  // this project. The STRUCTURE of the bill is always produced by the same
  // in-repo parser, so behaviour is identical either way.
  billOcr: {
    provider: process.env.BILL_OCR_PROVIDER ?? "TEXT",
    endpoint: process.env.BILL_OCR_ENDPOINT ?? "",
    apiKey: process.env.BILL_OCR_API_KEY ?? "",
    timeoutMs: parseInt(process.env.BILL_OCR_TIMEOUT_MS ?? "30000", 10),
  },
  stockReceipts: {
    // Private, non-public directory for uploaded supplier bills. Must sit
    // OUTSIDE every static/web-served root — the bytes are only ever streamed
    // back through the authenticated stock-receipt document endpoint.
    storageDir: process.env.STOCK_RECEIPT_STORAGE_DIR ?? "storage/stock-receipts",
    maxBytes: STOCK_RECEIPT_MAX_BYTES,
  },
  // Notification channels. Each channel is a plain-REST adapter: the platform
  // POSTs a stable {channel, to, from, subject, message} envelope to the URL
  // configured here. A channel with NO url is honestly NOT_CONFIGURED — the
  // delivery-attempt ledger records that and nothing is ever faked as sent.
  notifications: {
    email: {
      url: process.env.NOTIFICATIONS_EMAIL_URL ?? "",
      apiKey: process.env.NOTIFICATIONS_EMAIL_API_KEY ?? "",
      from: process.env.NOTIFICATIONS_EMAIL_FROM ?? "",
      timeoutMs: parseInt(process.env.NOTIFICATIONS_EMAIL_TIMEOUT_MS ?? "15000", 10),
    },
    whatsapp: {
      url: process.env.NOTIFICATIONS_WHATSAPP_URL ?? "",
      apiKey: process.env.NOTIFICATIONS_WHATSAPP_API_KEY ?? "",
      from: process.env.NOTIFICATIONS_WHATSAPP_FROM ?? "",
      timeoutMs: parseInt(process.env.NOTIFICATIONS_WHATSAPP_TIMEOUT_MS ?? "15000", 10),
    },
    sms: {
      url: process.env.NOTIFICATIONS_SMS_URL ?? "",
      apiKey: process.env.NOTIFICATIONS_SMS_API_KEY ?? "",
      from: process.env.NOTIFICATIONS_SMS_FROM ?? "",
      timeoutMs: parseInt(process.env.NOTIFICATIONS_SMS_TIMEOUT_MS ?? "15000", 10),
    },
  },
});
