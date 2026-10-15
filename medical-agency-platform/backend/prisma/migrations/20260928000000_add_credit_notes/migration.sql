-- Additive migration: Credit Note Foundation (Phase 5.9)
--
-- Creates ONLY the `credit_notes`, `credit_note_items`, and
-- `credit_note_number_counters` tables. No existing table, column, index,
-- constraint, enum, or data row is touched; no backfill is performed.
-- The `InvoiceTaxMode` and `TaxabilityStatus` enums already exist (Phase 5.7 /
-- Phase 5.6) and are reused — nothing new is defined here.
--
--   credit_notes (1:1 with payments — payment_id UNIQUE)
--     - Immutable full-refund credit note built ONLY from authoritative
--       historical data: the order's REFUNDED Payment (full Phase 5.8 refund
--       metadata) + the order's issued Invoice (Phase 5.7) whose frozen
--       amounts/tax/seller/buyer/POS rows are REVERSED verbatim — no GST
--       formula is re-run and no live profile/classification is ever read.
--     - one refund → one credit note (payment_id is UNIQUE and NOT NULL —
--       a second credit note for the same payment is impossible at the DB
--       level), and credit_note_number is UNIQUE.
--     - order_id / payment_id / invoice_id are RESTRICT FKs (a row referenced
--       by a credit note can never be deleted) mirroring the invoice links.
--     - original_invoice_number / original_invoice_date are frozen copies of
--       the referenced invoice's own number/date for human reading.
--     - credit_note_number UNIQUE, from a DB-backed per-financial-year
--       sequence (credit_note_number_counters — a SEPARATE table from
--       invoice_number_counters), format CN/{FY}/{seq:06d}.
--     - totalAmount is the REVERSED invoice total and must reconcile EXACTLY
--       with the refunded payment amount (enforced in the service: any
--       mismatch fails closed — no invented difference is ever written).
--     - Immutability is enforced in the service layer:
--       createCreditNoteForRefund() + createForOrder() + a read-only finder
--       only; no update/delete/void pathway exists.
--
--   credit_note_items (1:N with credit_notes)
--     - Verbatim frozen copies of the ORIGINAL InvoiceItem rows (commercial
--       identity, HSN, taxability, rates, every tax component).
--     - invoice_item_id / medicine_id are plain historical references,
--       deliberately WITHOUT FKs: the line self-contains everything.
--
--   credit_note_number_counters
--     - One row per financial year (April 1 – March 31). Sequence allocation
--       is an atomic upsert increment under the unique financial_year key —
--       concurrent credit-note creations can never mint the same number
--       (no MAX+1, no random, no timestamps, no client-side values).
--
-- NO credit-note auto-trigger from the refund endpoint, NO PDF/QR/IRN,
-- NO e-invoicing, NO GST returns, NO public create data from any client, and
-- NO Phase 5.10 (PDF) / Phase 5.11 (UI/reports) work in this migration.

CREATE TABLE "credit_notes" (
    "id" SERIAL NOT NULL,
    "credit_note_number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "tax_mode" "InvoiceTaxMode" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "reason" TEXT NOT NULL,

    "order_id" INTEGER NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "invoice_id" INTEGER NOT NULL,
    "original_invoice_number" TEXT NOT NULL,
    "original_invoice_date" TIMESTAMP(3) NOT NULL,

    "seller_legal_name" TEXT,
    "seller_trade_name" TEXT,
    "seller_gstin" TEXT,
    "seller_pan" TEXT,
    "seller_address_line_1" TEXT,
    "seller_address_line_2" TEXT,
    "seller_city" TEXT,
    "seller_state" TEXT,
    "seller_state_code" TEXT,
    "seller_pincode" TEXT,

    "buyer_full_name" TEXT,
    "buyer_business_name" TEXT,
    "buyer_gstin" TEXT,
    "buyer_email" TEXT,
    "buyer_phone" TEXT,
    "buyer_address_line_1" TEXT,
    "buyer_address_line_2" TEXT,
    "buyer_city" TEXT,
    "buyer_state" TEXT,
    "buyer_state_code" TEXT,
    "buyer_pincode" TEXT,

    "place_of_supply_state" TEXT,
    "place_of_supply_state_code" TEXT,

    "gross_amount" DECIMAL(12,2) NOT NULL,
    "taxable_amount" DECIMAL(12,2) NOT NULL,
    "cgst_amount" DECIMAL(12,2) NOT NULL,
    "sgst_amount" DECIMAL(12,2) NOT NULL,
    "igst_amount" DECIMAL(12,2) NOT NULL,
    "cess_amount" DECIMAL(12,2) NOT NULL,
    "total_tax" DECIMAL(12,2) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "credit_notes_credit_note_number_key" ON "credit_notes"("credit_note_number");
CREATE UNIQUE INDEX "credit_notes_payment_id_key" ON "credit_notes"("payment_id");
CREATE INDEX "credit_notes_financial_year_idx" ON "credit_notes"("financial_year");

ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "credit_note_items" (
    "id" SERIAL NOT NULL,
    "credit_note_id" INTEGER NOT NULL,
    "invoice_item_id" INTEGER,
    "medicine_id" INTEGER,
    "medicine_name" TEXT NOT NULL,
    "manufacturer_name" TEXT NOT NULL,
    "pack_size" TEXT NOT NULL,
    "hsn_code" TEXT,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "taxability" "TaxabilityStatus" NOT NULL,
    "gst_rate" DECIMAL(5,2),
    "cess_rate" DECIMAL(5,2),
    "taxable_amount" DECIMAL(12,2) NOT NULL,
    "cgst_amount" DECIMAL(12,2) NOT NULL,
    "sgst_amount" DECIMAL(12,2) NOT NULL,
    "igst_amount" DECIMAL(12,2) NOT NULL,
    "cess_amount" DECIMAL(12,2) NOT NULL,
    "total_tax" DECIMAL(12,2) NOT NULL,
    "line_total" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_note_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "credit_note_items_credit_note_id_idx" ON "credit_note_items"("credit_note_id");

ALTER TABLE "credit_note_items" ADD CONSTRAINT "credit_note_items_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "credit_note_number_counters" (
    "id" SERIAL NOT NULL,
    "financial_year" TEXT NOT NULL,
    "last_sequence" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_note_number_counters_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "credit_note_number_counters_financial_year_key" ON "credit_note_number_counters"("financial_year");