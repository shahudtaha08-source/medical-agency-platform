-- Additive migration: Immutable Order Billing Snapshot (Phase 5.5)
--
-- Creates ONLY the order_billing_snapshots table (1:1 with orders).
-- No existing table, column, index, constraint, or data row is touched; no
-- backfill is performed. There are zero orders in the verified DB, and even
-- where orders exist later, NO snapshot is ever auto-created for existing
-- orders by this migration.
--
--   order_billing_snapshots
--     - order_id UNIQUE → exactly one immutable historical snapshot per order
--       (owns the snapshot lifecycle: ON DELETE CASCADE, mirroring order_items).
--     - seller_* columns are a COPY of BusinessProfile at snapshot time;
--       buyer_* a COPY of the order owner's CustomerBillingProfile; all NULLABLE
--       because client data is still pending — no fake GSTIN/PAN is inserted.
--     - place_of_supply_state / _code are RESOLVED from customer billing state
--       at snapshot time; never inferred or calculated.
--     - immutability is enforced in the service layer: the model exposes only
--       find() + create(); there is no UPDATE/DELETE pathway in this phase.
--
-- NO GST tax calculation, no CGST/SGST/IGST, no invoice generation, no invoice
-- numbering, no PDF, no credit notes, no e-invoicing/IRN/QR logic exists.

CREATE TABLE "order_billing_snapshots" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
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
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_billing_snapshots_pkey" PRIMARY KEY ("id")
);

-- One snapshot per order; the unique constraint also serves the order_id lookup.
CREATE UNIQUE INDEX "order_billing_snapshots_order_id_key" ON "order_billing_snapshots"("order_id");

ALTER TABLE "order_billing_snapshots" ADD CONSTRAINT "order_billing_snapshots_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;