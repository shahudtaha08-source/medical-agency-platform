-- Additive migration: Refund reconciliation (Phase 5.8)
--
-- Extends the existing `payments` table with four NULLABLE refund
-- reconciliation columns. This is the SMALLEST safe additive model change for
-- the FULL-REFUND-ONLY contract: exactly one full refund per payment is
-- represented directly on the Payment row. No new tables, no new enums, no
-- existing column/index/constraint/data change, no backfill.
--
--   provider_refund_id   TEXT          The provider refund entity id (`rfnd_*`)
--                                      recorded from the RECOVERED or CREATED
--                                      Razorpay refund — never client-supplied.
--   refunded_at          TIMESTAMP(3)  Server timestamp of the confirmed
--                                      SUCCEEDED -> REFUNDED transition.
--   refund_amount        DECIMAL(12,2) The exact refunded amount — always equal
--                                      to `payments.amount` (full refund).
--   refund_currency      TEXT          Always 'INR' for this platform.
--
-- These are written ONCE, on the guarded transition, and are NULL for every
-- non-refunded payment. The invoice system (Phase 5.7) is untouched: a refund
-- never mutates invoices/invoice_items or any historical snapshot.

ALTER TABLE "payments" ADD COLUMN "provider_refund_id" TEXT;

ALTER TABLE "payments" ADD COLUMN "refunded_at" TIMESTAMP(3);

ALTER TABLE "payments" ADD COLUMN "refund_amount" DECIMAL(12,2);

ALTER TABLE "payments" ADD COLUMN "refund_currency" TEXT;