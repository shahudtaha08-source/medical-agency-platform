-- Additive migration: Customer Cart foundation (Phase 3.1)
--
-- Creates ONLY the cart structures. No existing table, column, index,
-- constraint, enum, or data row is touched.
--
--   carts        — one per customer (user_id UNIQUE), lazily created
--   cart_items   — one row per (cart, ShopMedicine); UNIQUE(cart_id, shop_medicine_id)
--                  prevents the same product appearing twice in a cart
--
-- Stock semantics unchanged: cart operations never write inventory_batches
-- or stock_movements. Cart does NOT reserve stock — final stock validation
-- belongs to the future order/checkout transaction.

CREATE TABLE "carts" (
    "id" SERIAL PRIMARY KEY,
    "user_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id")
      REFERENCES "users"("id") ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE UNIQUE INDEX "carts_user_id_key" ON "carts"("user_id");

CREATE TABLE "cart_items" (
    "id" SERIAL PRIMARY KEY,
    "cart_id" INTEGER NOT NULL,
    "shop_medicine_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id")
      REFERENCES "carts"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT "cart_items_shop_medicine_id_fkey" FOREIGN KEY ("shop_medicine_id")
      REFERENCES "shop_medicines"("id") ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "cart_items_cart_id_shop_medicine_id_key" ON "cart_items"("cart_id", "shop_medicine_id");
CREATE INDEX "cart_items_cart_id_idx" ON "cart_items"("cart_id");
CREATE INDEX "cart_items_shop_medicine_id_idx" ON "cart_items"("shop_medicine_id");
