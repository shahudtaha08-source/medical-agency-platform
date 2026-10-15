-- Shop Catalog — medicines the shop actively sells.
-- References the Master Medicine Catalog without copying it; shop-specific
-- pricing is independent of Master MRP. One shop entry per master medicine
-- (UNIQUE medicine_id). Customers see only isActive = true rows via
-- GET /api/catalog. Additive-only migration: no existing table is touched.

CREATE TABLE "shop_medicines" (
    "id" SERIAL PRIMARY KEY,
    "medicine_id" INTEGER NOT NULL,
    "selling_price" DECIMAL(12,2) NOT NULL,
    "discount_percent" DECIMAL(5,2),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_medicines_medicine_id_fkey" FOREIGN KEY ("medicine_id")
      REFERENCES "medicines"("id") ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "shop_medicines_medicine_id_key" ON "shop_medicines"("medicine_id");

CREATE INDEX "shop_medicines_is_active_idx" ON "shop_medicines"("is_active");
