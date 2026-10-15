-- Chunk 3: structured fields for alternatives (same composition/strength,
-- different manufacturer) and variants (same manufacturer, same product
-- family). Additive only — no existing columns touched, no data loss.

ALTER TABLE "medicines"
  ADD COLUMN "ingredient_name" TEXT,
  ADD COLUMN "strength_value" DECIMAL(10,3),
  ADD COLUMN "strength_unit" TEXT,
  ADD COLUMN "composition_parsed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "product_family" TEXT;

CREATE INDEX "medicines_alternatives_idx" ON "medicines"("ingredient_name", "strength_value", "strength_unit");
CREATE INDEX "medicines_variants_idx" ON "medicines"("manufacturer_id", "product_family");

-- Existing rows (if any were already imported before this migration) keep
-- ingredient_name/strength_value/strength_unit/product_family as NULL and
-- composition_parsed as false until backend/scripts/backfill-composition.ts
-- is run against them. No data is fabricated by this migration.
