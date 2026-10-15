-- RECONSTRUCTED MIGRATION (HIGH CONFIDENCE — not byte-exact history)
--
-- Applied to the database 2026-08-11 (checksum
-- da9f4157a1ddac60f73531bb0f31fecd146d5ec60f6e8ca65de4edad4d8747bb); original
-- bytes never committed to git. Reconstructed from the delivered inventory
-- chunk SQL (backend/deliverables/inventory-chunk2/migration.sql), whose
-- constraint/index definitions match the live database exactly:
--   - suppliers / inventory_batches tables, all FKs (RESTRICT / SET NULL),
--     unique (medicine_id, batch_number), all 5 indexes — verified via
--     pg_constraint / pg_indexes during the read-only audit.
--
-- Checksum will not match the DB record — expected, see
-- migrations/README-RECONSTRUCTION.md.

-- Suppliers for inventory batch provenance
CREATE TABLE "suppliers" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");

-- Inventory batch tracking — stock is managed per batch/lot with expiry
CREATE TABLE "inventory_batches" (
    "id" SERIAL PRIMARY KEY,
    "medicine_id" INTEGER NOT NULL,
    "batch_number" TEXT NOT NULL,
    "expiry_date" DATE NOT NULL,
    "quantity" INTEGER NOT NULL,
    "purchase_price" DECIMAL(12,2) NOT NULL,
    "selling_price" DECIMAL(12,2) NOT NULL,
    "minimum_stock_threshold" INTEGER NOT NULL DEFAULT 0,
    "supplier_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_batches_medicine_id_fkey" FOREIGN KEY ("medicine_id")
      REFERENCES "medicines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "inventory_batches_supplier_id_fkey" FOREIGN KEY ("supplier_id")
      REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "inventory_batches_medicine_id_batch_number_key"
  ON "inventory_batches"("medicine_id", "batch_number");
CREATE INDEX "inventory_batches_batch_number_idx" ON "inventory_batches"("batch_number");
CREATE INDEX "inventory_batches_expiry_date_idx" ON "inventory_batches"("expiry_date");
CREATE INDEX "inventory_batches_medicine_id_idx" ON "inventory_batches"("medicine_id");
CREATE INDEX "inventory_batches_supplier_id_idx" ON "inventory_batches"("supplier_id");
