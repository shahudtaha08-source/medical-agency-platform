-- Additive migration: Order foundation (Phase 3.3)
--
-- Creates ONLY the order structures. No existing table, column, index,
-- constraint, enum, or data row is touched.
--
--   order_status enum  — minimal PENDING status (workflow is a later phase)
--   orders             — immutable commercial snapshot per customer order
--   order_items        — product/price snapshot rows (independent of future
--                        ShopMedicine changes)
--
-- Ordering semantics: created inside ONE transaction that locks inventory
-- batch rows (SELECT ... FOR UPDATE), revalidates stock, deducts quantity,
-- writes OUTWARD stock movements, and clears the cart — all-or-nothing.

CREATE TYPE "OrderStatus" AS ENUM ('PENDING');

CREATE TABLE "orders" (
    "id" SERIAL PRIMARY KEY,
    "user_id" INTEGER NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "subtotal" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id")
      REFERENCES "users"("id") ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX "orders_user_id_created_at_idx" ON "orders"("user_id", "created_at");

CREATE TABLE "order_items" (
    "id" SERIAL PRIMARY KEY,
    "order_id" INTEGER NOT NULL,
    "shop_medicine_id" INTEGER NOT NULL,
    "medicine_id" INTEGER NOT NULL,
    "medicine_name" TEXT NOT NULL,
    "manufacturer_name" TEXT NOT NULL,
    "pack_size" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "line_total" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id")
      REFERENCES "orders"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT "order_items_shop_medicine_id_fkey" FOREIGN KEY ("shop_medicine_id")
      REFERENCES "shop_medicines"("id") ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");
CREATE INDEX "order_items_shop_medicine_id_idx" ON "order_items"("shop_medicine_id");
