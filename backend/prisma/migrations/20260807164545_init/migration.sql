-- RECONSTRUCTED MIGRATION (HIGH CONFIDENCE — not byte-exact history)
--
-- The original SQL for this migration was applied to the database on
-- 2026-08-07 (recorded finished in _prisma_migrations, checksum
-- aaac099ec794d06ad410d2192dd3b1a33e78ad644f3f80ca2789659e0d447fba) but the
-- original file bytes were never committed to git. This file reconstructs
-- the migration's semantic content, proven by live database state:
--   - public.app_meta exists with exactly these columns/defaults
--   - extension pg_trgm is installed (installed 2026-08-07 per cluster
--     state; the shared-name add_medicine_catalog migration's DB-applied
--     variant provably did NOT create the trgm indexes, so the extension
--     creation most plausibly happened here)
--
-- The DB row's checksum will NOT match this reconstruction — that is
-- expected and documented; see migrations/README-RECONSTRUCTION.md.

-- Placeholder application model proving the DB connection + migration
-- pipeline works end-to-end. Unused by application code.
CREATE TABLE "app_meta" (
    "id" SERIAL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX "app_meta_key_key" ON "app_meta"("key");

CREATE EXTENSION IF NOT EXISTS "pg_trgm";
