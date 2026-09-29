-- Additive migration: Phase 6 — Supplier Bill Scanning / Stock Receipts.
--
-- Creates ONLY new objects and adds NULLABLE columns. No existing table is
-- dropped, renamed, truncated or re-typed; no existing column loses data; no
-- existing row is touched. `medicines` (253,973 master rows) is read-only
-- here and is NOT referenced by this migration at all.
--
-- ON APPROVAL the new stock_receipt_items post into the EXISTING
-- inventory_batches / stock_movements tables. No second inventory system is
-- created.

-- ============================================================
-- 1. Supplier GSTIN (nullable + unique)
-- ============================================================
-- Nullable UNIQUE: PostgreSQL allows any number of NULLs in a unique column,
-- so every pre-existing supplier (including any row with no GSTIN yet) is
-- preserved and never collides.
ALTER TABLE "suppliers" ADD COLUMN "gstin" TEXT;

CREATE UNIQUE INDEX "suppliers_gstin_key" ON "suppliers"("gstin");

-- ============================================================
-- 2. Enums
-- ============================================================
CREATE TYPE "ReceiptStatus" AS ENUM (
    'UPLOADED',
    'PROCESSING',
    'REVIEW_REQUIRED',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
    'FAILED'
);

CREATE TYPE "ReceiptItemMatchStatus" AS ENUM ('MATCHED', 'NEEDS_REVIEW', 'UNMATCHED');

CREATE TYPE "ReceiptAuditAction" AS ENUM (
    'DOCUMENT_UPLOADED',
    'EXTRACTION_STARTED',
    'EXTRACTION_COMPLETED',
    'EXTRACTION_FAILED',
    'ITEM_CORRECTED',
    'SUBMITTED_FOR_APPROVAL',
    'APPROVED',
    'REJECTED',
    'INVENTORY_POSTED'
);

-- ============================================================
-- 3. uploaded_documents — original bill bytes, stored privately
-- ============================================================
CREATE TABLE "uploaded_documents" (
    "id" SERIAL NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "checksum_sha256" TEXT NOT NULL,
    "uploaded_by_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploaded_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uploaded_documents_storage_key_key" ON "uploaded_documents"("storage_key");
CREATE INDEX "uploaded_documents_uploaded_by_id_idx" ON "uploaded_documents"("uploaded_by_id");
CREATE INDEX "uploaded_documents_checksum_sha256_idx" ON "uploaded_documents"("checksum_sha256");

ALTER TABLE "uploaded_documents"
    ADD CONSTRAINT "uploaded_documents_uploaded_by_id_fkey"
    FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================
-- 4. stock_receipts — one supplier / purchase bill
-- ============================================================
CREATE TABLE "stock_receipts" (
    "id" SERIAL NOT NULL,
    "receipt_number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "status" "ReceiptStatus" NOT NULL DEFAULT 'UPLOADED',

    "supplier_id" INTEGER,
    "supplier_name_extracted" TEXT,
    "supplier_gstin_extracted" TEXT,
    "supplier_name" TEXT,
    "supplier_gstin" TEXT,

    "invoice_number_extracted" TEXT,
    "invoice_date_extracted" TEXT,
    "invoice_number" TEXT,
    "invoice_date" DATE,

    "document_id" INTEGER,

    "extraction_provider" TEXT,
    "extraction_text" TEXT,
    "extraction_raw" JSONB,
    "extraction_error" TEXT,
    "extraction_confidence" DECIMAL(6,5),

    "subtotal" DECIMAL(12,2),
    "tax_total" DECIMAL(12,2),
    "grand_total" DECIMAL(12,2),

    "duplicate_key" TEXT,

    "uploaded_by_id" INTEGER NOT NULL,
    "uploaded_by_email" TEXT NOT NULL,
    "reviewed_by_id" INTEGER,
    "reviewed_by_email" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "submitted_at" TIMESTAMP(3),
    "decided_by_id" INTEGER,
    "decided_by_email" TEXT,
    "decided_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "inventory_posted_at" TIMESTAMP(3),

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_receipts_receipt_number_key" ON "stock_receipts"("receipt_number");
CREATE UNIQUE INDEX "stock_receipts_document_id_key" ON "stock_receipts"("document_id");
CREATE UNIQUE INDEX "stock_receipts_duplicate_key_key" ON "stock_receipts"("duplicate_key");
CREATE INDEX "stock_receipts_status_idx" ON "stock_receipts"("status");
CREATE INDEX "stock_receipts_supplier_id_idx" ON "stock_receipts"("supplier_id");
CREATE INDEX "stock_receipts_status_created_at_idx" ON "stock_receipts"("status", "created_at");
CREATE INDEX "stock_receipts_created_at_idx" ON "stock_receipts"("created_at");

ALTER TABLE "stock_receipts"
    ADD CONSTRAINT "stock_receipts_supplier_id_fkey"
    FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "stock_receipts"
    ADD CONSTRAINT "stock_receipts_document_id_fkey"
    FOREIGN KEY ("document_id") REFERENCES "uploaded_documents"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "stock_receipts"
    ADD CONSTRAINT "stock_receipts_uploaded_by_id_fkey"
    FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================
-- 5. stock_receipt_items — one medicine line per bill
-- ============================================================
-- `medicine_id` is intentionally a PLAIN column (no FK): a receipt line is
-- self-contained purchase history and must never be invalidated by a later
-- change to the master catalogue. It is NULL while the line is unmatched.
CREATE TABLE "stock_receipt_items" (
    "id" SERIAL NOT NULL,
    "receipt_id" INTEGER NOT NULL,
    "line_number" INTEGER NOT NULL,

    "extracted_product_name" TEXT,
    "extracted_quantity" INTEGER,
    "extracted_free_quantity" INTEGER,
    "extracted_batch_number" TEXT,
    "extracted_mfg_date" TEXT,
    "extracted_expiry_date" TEXT,
    "extracted_mrp" DECIMAL(12,2),
    "extracted_purchase_rate" DECIMAL(12,2),
    "extracted_selling_price" DECIMAL(12,2),
    "extracted_discount" DECIMAL(5,2),
    "extracted_tax_rate" DECIMAL(5,2),
    "extracted_tax_amount" DECIMAL(12,2),
    "extracted_line_total" DECIMAL(12,2),
    "extracted_raw_line" TEXT,
    "field_confidence" JSONB,

    "medicine_id" INTEGER,
    "match_status" "ReceiptItemMatchStatus" NOT NULL DEFAULT 'UNMATCHED',
    "match_reason" TEXT,
    "match_tier" INTEGER,
    "product_name" TEXT,
    "quantity" INTEGER,
    "free_quantity" INTEGER,
    "batch_number" TEXT,
    "mfg_date" DATE,
    "expiry_date" DATE,
    "mrp" DECIMAL(12,2),
    "purchase_rate" DECIMAL(12,2),
    "selling_price" DECIMAL(12,2),
    "discount_percent" DECIMAL(5,2),
    "tax_rate" DECIMAL(5,2),
    "tax_amount" DECIMAL(12,2),
    "line_total" DECIMAL(12,2),
    "is_manual" BOOLEAN NOT NULL DEFAULT false,

    "inventory_batch_id" INTEGER,
    "quantity_before" INTEGER,
    "quantity_after" INTEGER,

    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_receipt_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_receipt_items_receipt_id_line_number_key" ON "stock_receipt_items"("receipt_id", "line_number");
CREATE INDEX "stock_receipt_items_medicine_id_idx" ON "stock_receipt_items"("medicine_id");
CREATE INDEX "stock_receipt_items_inventory_batch_id_idx" ON "stock_receipt_items"("inventory_batch_id");

ALTER TABLE "stock_receipt_items"
    ADD CONSTRAINT "stock_receipt_items_receipt_id_fkey"
    FOREIGN KEY ("receipt_id") REFERENCES "stock_receipts"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stock_receipt_items"
    ADD CONSTRAINT "stock_receipt_items_inventory_batch_id_fkey"
    FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================
-- 6. stock_receipt_audits — append-only chain of custody
-- ============================================================
CREATE TABLE "stock_receipt_audits" (
    "id" SERIAL NOT NULL,
    "receipt_id" INTEGER NOT NULL,
    "action" "ReceiptAuditAction" NOT NULL,
    "actor_user_id" INTEGER,
    "actor_email" TEXT NOT NULL,
    "actor_role" TEXT NOT NULL,
    "note" TEXT,
    "payload" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_receipt_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_receipt_audits_receipt_id_created_at_idx" ON "stock_receipt_audits"("receipt_id", "created_at");

ALTER TABLE "stock_receipt_audits"
    ADD CONSTRAINT "stock_receipt_audits_receipt_id_fkey"
    FOREIGN KEY ("receipt_id") REFERENCES "stock_receipts"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================
-- 7. stock_receipt_sequences — DB-backed SR/{FY} numbering
-- ============================================================
CREATE TABLE "stock_receipt_sequences" (
    "id" SERIAL NOT NULL,
    "financial_year" TEXT NOT NULL,
    "last_sequence" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_receipt_sequences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_receipt_sequences_financial_year_key" ON "stock_receipt_sequences"("financial_year");
