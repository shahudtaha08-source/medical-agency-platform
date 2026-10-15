-- Phase 6.1 — ADMIN-only supplier traceability.
--
-- Adds the four supplier CONTACT columns needed by the traceability view
-- (contact person, phone, email, address).
--
-- SAFETY NOTES:
--   * Every column is NULLABLE, so this can only ever be additive: no existing
--     row needs a value and none is invented. NULL means "not known".
--   * NONE of them is UNIQUE, so two suppliers sharing a phone number (or both
--     having none) can never collide on a unique index. Only `name` and
--     `gstin` carry unique constraints.
--   * `IF NOT EXISTS` makes this safe to apply even if it is somehow re-run.
--
-- No data is backfilled and no existing receipt, batch, movement, order or
-- medicine row is touched.

ALTER TABLE "suppliers"
  ADD COLUMN IF NOT EXISTS "contact_person" TEXT,
  ADD COLUMN IF NOT EXISTS "phone" TEXT,
  ADD COLUMN IF NOT EXISTS "email" TEXT,
  ADD COLUMN IF NOT EXISTS "address" TEXT;

-- The traceability screen filters and searches by supplier name and lists a
-- supplier's receipts newest-first. `name` is already UNIQUE (hence indexed);
-- these two support the receipt-history and filter access paths.
CREATE INDEX IF NOT EXISTS "suppliers_contact_person_idx" ON "suppliers" ("contact_person");
CREATE INDEX IF NOT EXISTS "stock_receipts_supplier_id_created_at_idx"
  ON "stock_receipts" ("supplier_id", "created_at" DESC);
