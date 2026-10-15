-- Additive migration: Immutable GST Invoice (Phase 5.7)
--
-- Creates ONLY the `invoices`, `invoice_items`, and `invoice_number_counters`
-- tables plus the `InvoiceTaxMode` enum. No existing table, column, index,
-- constraint, or data row is touched; no backfill is performed.
--
--   invoices (1:1 with orders — order_id UNIQUE)
--     - Immutable GST invoice built only from historical/authoritative stored
--       data (OrderItem, OrderBillingSnapshot, MedicineTaxClassification,
--       BusinessProfile.pricingTaxMode) + the Phase 5.6 pure GST engine.
--     - seller_* / buyer_* / placeOfSupply_* are FROZEN copies of the order's
--       OrderBillingSnapshot (never re-read from live profiles afterward).
--     - tax_mode is the resolved pricing tax mode (INCLUSIVE/EXCLUSIVE);
--       creation fails on PENDING — no default mode is ever assumed.
--     - invoice_number UNIQUE, from a DB-backed per-financial-year sequence
--       (invoice_number_counters), format INV/{FY}/{seq:06d} — a platform-
--       internal canonical format, not legally mandated.
--     - gross/taxable/cgst/sgst/igst/cess/totalTax/totalAmount are the GST
--       engine results: totalTax == cgst+sgst+igst+cess, totalAmount ==
--       taxable+totalTax (invariants verified in the Phase 5.7 tests).
--     - payment_id is a nullable historical reference to the order's single
--       Payment when one existed at creation (ON DELETE SET NULL — deleting a
--       payment never cascades to the invoice). currency defaults to INR.
--     - Immutability is enforced in the service layer: createInvoiceForOrder()
--       + a read-only finder only; no update/delete/void pathway exists.
--
--   invoice_items (1:N with invoices)
--     - Frozen line copies of the historical OrderItem (commercial) +
--       MedicineTaxClassification (hsn/taxability/rates) + GST engine output.
--     - medicine_id is a plain historical reference, deliberately WITHOUT a FK:
--       the invoice line self-contains medicine name/manufacturer/packSize so
--       the record survives even if the live Medicine row is deleted.
--
--   invoice_number_counters
--     - One row per financial year (April 1 – March 31). Sequence allocation
--       is an atomic upsert increment under the unique financial_year key —
--       concurrent creations can never mint the same number (no MAX+1, no
--       random, no timestamps, no client-side values).
--
-- NO credit notes, NO refund changes, NO cancellation changes, NO PDF/QR/IRN,
-- NO e-invoicing, NO public create endpoint, NO auto-trigger from order or
-- payment movement.

CREATE TYPE "InvoiceTaxMode" AS ENUM ('INCLUSIVE', 'EXCLUSIVE');

CREATE TABLE "invoices" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "invoice_date" TIMESTAMP(3) NOT NULL,
    "tax_mode" "InvoiceTaxMode" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',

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

    "payment_id" INTEGER,

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoices_order_id_key" ON "invoices"("order_id");
CREATE UNIQUE INDEX "invoices_invoice_number_key" ON "invoices"("invoice_number");
CREATE INDEX "invoices_invoice_date_idx" ON "invoices"("invoice_date");

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "invoice_items" (
    "id" SERIAL NOT NULL,
    "invoice_id" INTEGER NOT NULL,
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

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "invoice_items_invoice_id_idx" ON "invoice_items"("invoice_id");

ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "invoice_number_counters" (
    "id" SERIAL NOT NULL,
    "financial_year" TEXT NOT NULL,
    "last_sequence" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_number_counters_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_number_counters_financial_year_key" ON "invoice_number_counters"("financial_year");