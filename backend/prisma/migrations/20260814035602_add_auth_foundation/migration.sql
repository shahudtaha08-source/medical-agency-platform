-- RECONSTRUCTED MIGRATION (HIGH CONFIDENCE — not byte-exact history)
--
-- Applied to the database 2026-08-14 (checksum
-- 4ed78757d3e0a4d250c4d5dfa067bcaa33a9d407ed0f55f191ca55ac2a5daef5); original
-- bytes never committed to git. Semantically identical to the superseded
-- local-only sibling 20260812000000_add_auth_foundation (archived, not
-- deleted). Live DB state proves these semantics: Role enum values, users
-- columns/defaults, email unique, role index — all verified via
-- information_schema during the read-only audit.
--
-- Checksum will not match the DB record — expected, see
-- migrations/README-RECONSTRUCTION.md.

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
