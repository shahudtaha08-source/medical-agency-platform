-- RECONSTRUCTED MIGRATION (HIGH CONFIDENCE — not byte-exact history)
--
-- Applied to the database 2026-08-22 (checksum
-- 9364073d39f52035aec444446bcf22b3c505840555d85668124459dfabf8e95d); original
-- bytes never committed to git. Reconstructed from live database state
-- (verified via information_schema/pg_indexes during the read-only audit):
-- medicines.import_batch_id, medicines.source_row_number,
-- import_batches.updated_at, and the composite tracking index.
--
-- Checksum will not match the DB record — expected, see
-- migrations/README-RECONSTRUCTION.md.

ALTER TABLE "medicines"
  ADD COLUMN "import_batch_id" INTEGER,
  ADD COLUMN "source_row_number" INTEGER;

CREATE INDEX "medicines_import_batch_id_source_row_number_idx"
  ON "medicines"("import_batch_id", "source_row_number");

ALTER TABLE "medicines"
  ADD CONSTRAINT "medicines_import_batch_id_fkey"
  FOREIGN KEY ("import_batch_id") REFERENCES "import_batches"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "import_batches"
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
