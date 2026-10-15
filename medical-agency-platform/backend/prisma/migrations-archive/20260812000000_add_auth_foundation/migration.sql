-- Chunk 1: authentication foundation. Purely additive — one new enum,
-- one new table. Does not touch medicines, manufacturers, import_batches,
-- app_meta, or any inventory-related tables.

CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'STAFF', 'ADMIN');

CREATE TABLE "users" (
    "id" SERIAL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'CUSTOMER',
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "users_email_key" UNIQUE ("email")
);

CREATE INDEX "users_role_idx" ON "users"("role");
