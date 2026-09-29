-- Phase 6.1 — indexes for the ADMIN traceability screen.
--
-- The traceability screen is explicitly designed for a database that will hold
-- millions of bills and movements, so every access path it uses is backed by an
-- index. Without these the ledger screens would fall back to sequential scans
-- exactly when the data gets large enough to matter.
--
-- All three are plain additive index creations: no data is read, rewritten or
-- removed, and none of them changes a query result. `CREATE INDEX IF NOT EXISTS`
-- makes each one safe to re-apply.

-- The ledger is sorted newest-first by default and can be filtered by the date
-- the batch was first received, which is a range scan on this column.
CREATE INDEX IF NOT EXISTS "inventory_batches_created_at_idx"
  ON "inventory_batches" ("created_at" DESC);

-- The movement timeline is "one batch, newest first", so the composite index
-- beats the existing single-column index on inventory_batch_id.
CREATE INDEX IF NOT EXISTS "stock_movements_inventory_batch_id_created_at_idx"
  ON "stock_movements" ("inventory_batch_id", "created_at" DESC);

-- Supplier invoice number is filterable on the traceability screen and is
-- nullable, so an unindexed filter would scan every receipt ever taken.
CREATE INDEX IF NOT EXISTS "stock_receipts_invoice_number_idx"
  ON "stock_receipts" ("invoice_number");
