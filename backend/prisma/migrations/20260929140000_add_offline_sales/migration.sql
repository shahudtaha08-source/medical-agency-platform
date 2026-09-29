-- Phase 6.2 — OFFLINE / COUNTER SALES and the shared online+offline stock ledger.
--
-- Goal: ONE authoritative inventory balance. An online order and a counter
-- sale must both be ordinary OUTWARD movements against `inventory_batches`,
-- so there is no offline pool, no "available" column to maintain by hand, and
-- nothing to keep in sync between channels.
--
-- Everything here is ADDITIVE. No existing table is dropped, no historical
-- stock movement is deleted or rewritten, and no inventory quantity is
-- overwritten.

-- ---------------------------------------------------------------------------
-- 1. WHY a movement happened.
--
-- `type` (INWARD/OUTWARD/ADJUSTMENT) only says which way stock went. The ledger
-- also has to distinguish an online sale from a counter sale from a supplier
-- delivery, otherwise the books cannot be split by sales channel.
-- ---------------------------------------------------------------------------
CREATE TYPE "MovementSource" AS ENUM (
  'SUPPLIER_RECEIPT',
  'ONLINE_SALE',
  'OFFLINE_SALE',
  'RETURN',
  'ORDER_CANCELLATION',
  'OFFLINE_SALE_VOID',
  'MANUAL_STOCK_IN',
  'MANUAL_STOCK_OUT',
  'MANUAL_ADJUSTMENT'
);

ALTER TABLE "stock_movements" ADD COLUMN "source" "MovementSource";

-- The acting user as a real FK, alongside the already-frozen `performed_by`
-- email. The email stays because it is a value frozen at the time of the
-- transaction; the FK is what lets an audit trail join to a user record.
ALTER TABLE "stock_movements" ADD COLUMN "performed_by_user_id" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_movements_performed_by_user_id_fkey'
  ) THEN
    ALTER TABLE "stock_movements"
      ADD CONSTRAINT "stock_movements_performed_by_user_id_fkey"
      FOREIGN KEY ("performed_by_user_id") REFERENCES "users"("id")
      ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. BACKFILL `source` for movements that already exist.
--
-- Derived strictly from data the rows already carry (type + reference_number);
-- nothing is guessed or invented, and every row gets a value that is a true
-- description of itself. The reference-number prefixes are the same ones the
-- existing writers already emit: `SR/{FY}/{n}` for an approved supplier bill,
-- `ORDER-{id}` for an order's OUTWARD movement and `ORDER-{id}-CANCEL` for
-- its restore. The `-CANCEL` test is evaluated BEFORE the plain `ORDER-` test
-- so a cancellation is not misread as a sale.
-- ---------------------------------------------------------------------------
UPDATE "stock_movements" SET "source" = 'SUPPLIER_RECEIPT'
 WHERE "type" = 'INWARD' AND "reference_number" LIKE 'SR/%';

UPDATE "stock_movements" SET "source" = 'ORDER_CANCELLATION'
 WHERE "type" = 'INWARD' AND "reference_number" LIKE 'ORDER-%-CANCEL';

UPDATE "stock_movements" SET "source" = 'MANUAL_STOCK_IN'
 WHERE "type" = 'INWARD' AND "source" IS NULL;

UPDATE "stock_movements" SET "source" = 'ONLINE_SALE'
 WHERE "type" = 'OUTWARD' AND "reference_number" LIKE 'ORDER-%'
   AND "reference_number" NOT LIKE 'ORDER-%-CANCEL';

UPDATE "stock_movements" SET "source" = 'MANUAL_STOCK_OUT'
 WHERE "type" = 'OUTWARD' AND "source" IS NULL;

UPDATE "stock_movements" SET "source" = 'MANUAL_ADJUSTMENT'
 WHERE "type" = 'ADJUSTMENT' AND "source" IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Indexes.
--
-- `reference_number` is how a transaction finds its own movements (an order's
-- allocation, a counter sale's lines, a cancellation's restores) when putting
-- stock back. Without this index every reversal would be a full table scan.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "stock_movements_reference_number_idx" ON "stock_movements" ("reference_number");
CREATE INDEX IF NOT EXISTS "stock_movements_source_idx" ON "stock_movements" ("source");
CREATE INDEX IF NOT EXISTS "stock_movements_performed_by_user_id_idx" ON "stock_movements" ("performed_by_user_id");

-- ---------------------------------------------------------------------------
-- 4. Counter sales.
--
-- A SEPARATE table from `orders`, on purpose: `orders.user_id` is NOT NULL
-- because every online order belongs to a registered customer with a saved
-- address and a GST-invoice billing snapshot. A walk-in has none of that, and
-- a placeholder customer row would corrupt the customer order list and every
-- invoice joined to it.
-- ---------------------------------------------------------------------------
CREATE TYPE "OfflineSaleStatus" AS ENUM ('RECORDED', 'VOID');

CREATE TABLE "offline_sales" (
  "id"                SERIAL PRIMARY KEY,
  "reference_number"  TEXT                NOT NULL,
  "status"            "OfflineSaleStatus" NOT NULL DEFAULT 'RECORDED',
  "financial_year"    TEXT                NOT NULL,
  "customer_name"     TEXT,
  "customer_phone"    TEXT,
  "customer_email"    TEXT,
  "notes"             TEXT,
  "subtotal"          DECIMAL(12,2)       NOT NULL,
  "discount_total"    DECIMAL(12,2)       NOT NULL DEFAULT 0,
  "grand_total"       DECIMAL(12,2)       NOT NULL,
  "recorded_by_id"    INTEGER              NOT NULL,
  "recorded_by_email" TEXT                 NOT NULL,
  "created_at"        TIMESTAMP(3)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"        TIMESTAMP(3)         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voided_at"         TIMESTAMP(3),
  "voided_by_id"      INTEGER,
  "voided_by_email"   TEXT,
  "void_reason"       TEXT
);

-- One counter-sale series, disjoint from SR/ (receipts), INV/ (invoices) and
-- CN/ (credit notes).
CREATE UNIQUE INDEX "offline_sales_reference_number_key" ON "offline_sales" ("reference_number");
CREATE INDEX "offline_sales_created_at_idx" ON "offline_sales" ("created_at" DESC);
CREATE INDEX "offline_sales_status_created_at_idx" ON "offline_sales" ("status", "created_at");
CREATE INDEX "offline_sales_recorded_by_id_created_at_idx" ON "offline_sales" ("recorded_by_id", "created_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offline_sales_recorded_by_id_fkey'
  ) THEN
    ALTER TABLE "offline_sales"
      ADD CONSTRAINT "offline_sales_recorded_by_id_fkey"
      FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id")
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- One row PER BATCH, not per requested line: a single line whose units span
-- two batches (FEFO expiry split) is two honest rows, which is what makes the
-- "which batch did this unit come from" audit answerable.
CREATE TABLE "offline_sale_items" (
  "id"                SERIAL PRIMARY KEY,
  "offline_sale_id"   INTEGER       NOT NULL,
  "line_number"       INTEGER       NOT NULL,
  "medicine_id"       INTEGER       NOT NULL,
  "inventory_batch_id" INTEGER      NOT NULL,
  "batch_number"      TEXT,
  "expiry_date"       DATE,
  "medicine_name"     TEXT          NOT NULL,
  "manufacturer_name" TEXT          NOT NULL,
  "pack_size"         TEXT,
  "quantity"          INTEGER       NOT NULL,
  "unit_price"        DECIMAL(12,2) NOT NULL,
  "line_total"        DECIMAL(12,2) NOT NULL,
  -- Stock immediately before/after this line, captured inside the same locked
  -- transaction that moved it.
  "quantity_before"   INTEGER,
  "quantity_after"    INTEGER,
  "created_at"        TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "offline_sale_items_offline_sale_id_line_number_key"
  ON "offline_sale_items" ("offline_sale_id", "line_number");
CREATE INDEX "offline_sale_items_medicine_id_idx" ON "offline_sale_items" ("medicine_id");
CREATE INDEX "offline_sale_items_inventory_batch_id_idx" ON "offline_sale_items" ("inventory_batch_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offline_sale_items_offline_sale_id_fkey'
  ) THEN
    ALTER TABLE "offline_sale_items"
      ADD CONSTRAINT "offline_sale_items_offline_sale_id_fkey"
      FOREIGN KEY ("offline_sale_id") REFERENCES "offline_sales"("id")
      ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offline_sale_items_medicine_id_fkey'
  ) THEN
    ALTER TABLE "offline_sale_items"
      ADD CONSTRAINT "offline_sale_items_medicine_id_fkey"
      FOREIGN KEY ("medicine_id") REFERENCES "medicines"("id")
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'offline_sale_items_inventory_batch_id_fkey'
  ) THEN
    ALTER TABLE "offline_sale_items"
      ADD CONSTRAINT "offline_sale_items_inventory_batch_id_fkey"
      FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id")
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- DB-backed per-financial-year sequence. The next number is an atomic upsert
-- increment on the unique financial_year key, so two clerks selling at the
-- same instant cannot mint the same number. A SEPARATE table from every other
-- number series so a counter sale can never consume an SR/INV/CN number.
CREATE TABLE "offline_sale_sequences" (
  "id"             SERIAL PRIMARY KEY,
  "financial_year" TEXT        NOT NULL,
  "last_sequence"  INTEGER     NOT NULL,
  "created_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "offline_sale_sequences_financial_year_key"
  ON "offline_sale_sequences" ("financial_year");
