-- Inventory Chunk 2: stock movement history.
-- Purely additive — creates one new table and one new enum type.
-- Does NOT touch medicines, manufacturers, or any existing inventory data.
--
-- INTEGRATION POINT: the foreign key below assumes your existing
-- InventoryBatch model's table is named "inventory_batches" (Prisma's
-- default pluralization, unless you set a different @@map). If your real
-- table has a different name, change the REFERENCES clause accordingly
-- before applying this.
--
-- To apply for real: either paste this into a new
-- `prisma migrate dev --name add_stock_movements --create-only` migration
-- folder and run `prisma migrate dev`, or run it directly with psql —
-- NOT executed here, no local DB access from this workspace.

CREATE TYPE "StockMovementType" AS ENUM ('IN', 'OUT', 'ADJUSTMENT');

CREATE TABLE "stock_movements" (
    "id" SERIAL PRIMARY KEY,
    "inventory_batch_id" INTEGER NOT NULL,
    "movement_type" "StockMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "quantity_before" INTEGER NOT NULL,
    "quantity_after" INTEGER NOT NULL,
    "reason" TEXT,
    "reference_type" TEXT,
    "reference_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_movements_inventory_batch_id_fkey"
        FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "stock_movements_batch_created_idx" ON "stock_movements"("inventory_batch_id", "created_at");
CREATE INDEX "stock_movements_batch_type_idx" ON "stock_movements"("inventory_batch_id", "movement_type");
