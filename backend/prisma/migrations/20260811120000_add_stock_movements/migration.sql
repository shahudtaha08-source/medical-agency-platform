-- RECONSTRUCTED MIGRATION (HIGH CONFIDENCE — not byte-exact history)
--
-- Applied to the database 2026-08-11 (checksum
-- 07a465b48816f66031607094bc6c7d348720b85005365b42b2ceb8da8bb9e8b9); original
-- bytes never committed to git. Reconstructed from the delivered inventory
-- chunk SQL (backend/deliverables/inventory-chunk2) — live DB enum and
-- table/index definitions match these semantics exactly (verified via
-- pg_type/pg_enum/pg_constraint/pg_indexes during the read-only audit).
--
-- Checksum will not match the DB record — expected, see
-- migrations/README-RECONSTRUCTION.md.

CREATE TYPE "MovementType" AS ENUM ('INWARD', 'OUTWARD', 'ADJUSTMENT');

-- Append-only stock movement ledger. quantity_before/quantity_after/delta
-- are computed server-side inside the same transaction as the batch update.
CREATE TABLE "stock_movements" (
    "id" SERIAL PRIMARY KEY,
    "inventory_batch_id" INTEGER NOT NULL,
    "type" "MovementType" NOT NULL,
    "delta" INTEGER NOT NULL,
    "quantity_before" INTEGER NOT NULL,
    "quantity_after" INTEGER NOT NULL,
    "notes" TEXT,
    "reference_number" TEXT,
    "performed_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_inventory_batch_id_fkey" FOREIGN KEY ("inventory_batch_id")
      REFERENCES "inventory_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "stock_movements_inventory_batch_id_idx" ON "stock_movements"("inventory_batch_id");
CREATE INDEX "stock_movements_type_idx" ON "stock_movements"("type");
CREATE INDEX "stock_movements_created_at_idx" ON "stock_movements"("created_at");
