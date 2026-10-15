-- Additive migration: notification delivery-attempt ledger + bill print format.
--
--   InvoicePrintFormat    - the shop's default print format (A4 / 80mm /
--                           dot matrix). A DISPLAY preference only: it never
--                           changes a frozen invoice or any stored amount.
--   notification_* enums  - channel / event / reference / status vocabulary
--                           for the delivery-attempt ledger.
--   notification_records  - append-only record of EVERY attempt to notify a
--                           party (Email / WhatsApp / SMS) about an order or
--                           bill event, with the honest outcome. Nothing is
--                           ever fabricated as delivered, and channel/recipient
--                           info is never written to any other table.
--
-- Everything here is ADDITIVE. No existing table/column/index/constraint/enum
-- value is dropped, altered, or backfilled. No data rows are seeded.

-- ---------------------------------------------------------------------------
-- 1. Bill print format (BusinessProfile singleton row, id = 1).
--    A4 is the safe default: a shop that never chooses still gets a full-page
--    bill. Existing row gets the default via the column DEFAULT.
-- ---------------------------------------------------------------------------
CREATE TYPE "InvoicePrintFormat" AS ENUM ('A4', 'THERMAL_80', 'DOT_MATRIX');

ALTER TABLE "business_profiles"
  ADD COLUMN "invoice_print_format" "InvoicePrintFormat" NOT NULL DEFAULT 'A4';

-- ---------------------------------------------------------------------------
-- 2. Notification vocabulary.
-- ---------------------------------------------------------------------------
CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'WHATSAPP', 'SMS');

CREATE TYPE "NotificationEventType" AS ENUM (
  'ORDER_ACCEPTED',
  'PAYMENT_SUCCESSFUL',
  'PICK_AND_PACK_UPDATED',
  'READY_TO_DISPATCH',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'ORDER_CANCELLED',
  'BILL_READY'
);

CREATE TYPE "NotificationReferenceType" AS ENUM ('ORDER', 'INVOICE', 'OFFLINE_SALE');

CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'NOT_CONFIGURED');

-- ---------------------------------------------------------------------------
-- 3. Delivery-attempt ledger.
-- ---------------------------------------------------------------------------
CREATE TABLE "notification_records" (
    "id" SERIAL NOT NULL,
    "event_type" "NotificationEventType" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "status" "NotificationStatus" NOT NULL,
    "reference_type" "NotificationReferenceType" NOT NULL,
    "reference_id" INTEGER NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT,
    "message" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3),
    "provider_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "notification_records_event_type_idx" ON "notification_records"("event_type");
CREATE INDEX "notification_records_channel_status_idx" ON "notification_records"("channel", "status");
CREATE INDEX "notification_records_reference_type_reference_id_idx" ON "notification_records"("reference_type", "reference_id");
CREATE INDEX "notification_records_created_at_idx" ON "notification_records"("created_at");