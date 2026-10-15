-- Additive migration: Medicine tax classification foundation (Phase 5.4)
--
-- Creates ONLY the tax-classification enum + table for MASTER medicines.
-- No existing table, column, index, constraint, enum value, or data row is
-- touched — in particular the 253,973-row `medicines` table is NOT altered
-- and receives NO tax columns, so no backfill is possible or needed.
--
--   TaxabilityStatus — PENDING is the only initial state. TAXABLE / EXEMPT /
--   NIL_RATED / NON_TAXABLE are set only from authoritative client/CA data.
--   The enum intentionally contains ONLY values the data model needs — no
--   invented legally-significant categories.
--
--   medicine_tax_classifications
--     - 1:1 (UNIQUE medicine_id FK) → classification belongs to the MASTER
--       medicine, never to shop_medicines (selling configuration).
--     - hsn_code / gst_rate / cess_rate are NULLABLE; the table is EMPTY at
--       migration time and grows lazily only when STAFF/ADMIN saves a
--       classification. No HSN code or GST rate is invented for any of the
--       253,973 existing medicines.
--
-- NO tax calculation, no CGST/SGST/IGST/CESS logic, no invoice structures —
-- this is classification storage only (future phases).

CREATE TYPE "TaxabilityStatus" AS ENUM ('PENDING', 'TAXABLE', 'EXEMPT', 'NIL_RATED', 'NON_TAXABLE');

CREATE TABLE "medicine_tax_classifications" (
    "id" SERIAL NOT NULL,
    "medicine_id" INTEGER NOT NULL,
    "hsn_code" TEXT,
    "gst_rate" DECIMAL(5,2),
    "taxability_status" "TaxabilityStatus" NOT NULL DEFAULT 'PENDING',
    "cess_rate" DECIMAL(5,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "medicine_tax_classifications_pkey" PRIMARY KEY ("id")
);

-- Exactly one classification per master medicine (the only index needed — the
-- unique constraint already serves the medicine_id lookup path).
CREATE UNIQUE INDEX "medicine_tax_classifications_medicine_id_key" ON "medicine_tax_classifications"("medicine_id");

ALTER TABLE "medicine_tax_classifications" ADD CONSTRAINT "medicine_tax_classifications_medicine_id_fkey" FOREIGN KEY ("medicine_id") REFERENCES "medicines"("id") ON DELETE CASCADE ON UPDATE CASCADE;