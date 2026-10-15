-- Medicine Module: manufacturers, medicines, import_batches

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE "manufacturers" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "manufacturers_name_key" UNIQUE ("name")
);

CREATE TABLE "medicines" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "manufacturer_id" INTEGER NOT NULL,
    "mrp" DECIMAL(12,2) NOT NULL,
    "is_discontinued" BOOLEAN NOT NULL DEFAULT false,
    "price_on_request" BOOLEAN NOT NULL DEFAULT false,
    "pack_form" TEXT,
    "pack_container" TEXT,
    "pack_quantity" DECIMAL,
    "pack_unit" TEXT,
    "pack_size_raw" TEXT NOT NULL,
    "composition1" TEXT,
    "composition2" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "medicines_manufacturer_id_fkey" FOREIGN KEY ("manufacturer_id") REFERENCES "manufacturers"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "medicines_manufacturer_id_idx" ON "medicines"("manufacturer_id");
CREATE INDEX "medicines_pack_form_idx" ON "medicines"("pack_form");
CREATE INDEX "medicines_name_idx" ON "medicines"("name");
CREATE INDEX "medicines_name_trgm_idx" ON "medicines" USING gin ("name" gin_trgm_ops);
CREATE INDEX "medicines_composition1_trgm_idx" ON "medicines" USING gin ("composition1" gin_trgm_ops);

CREATE TABLE "import_batches" (
    "id" SERIAL PRIMARY KEY,
    "source_file" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "total_rows" INTEGER,
    "rows_imported" INTEGER NOT NULL DEFAULT 0,
    "rows_failed" INTEGER NOT NULL DEFAULT 0,
    "last_processed_id" INTEGER NOT NULL DEFAULT 0,
    "error_log" JSONB NOT NULL DEFAULT '[]',
    "stats" JSONB,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3)
);

CREATE INDEX "import_batches_source_file_status_idx" ON "import_batches"("source_file", "status");
