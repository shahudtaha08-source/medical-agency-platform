-- Additive migration: Business / Seller profile foundation (Phase 5.2)
--
-- Creates ONLY the seller-configuration structures. No existing table,
-- column, index, constraint, enum value, or data row is touched.
--
--   GSTRegistrationStatus — PENDING is the only initial state (no registration
--                           assumption is ever made until the client confirms)
--   PricingTaxMode        — PENDING until the client chooses INCLUSIVE/EXCLUSIVE
--   business_profiles     — SINGLETON row (fixed id = 1); every identity /
--                           contact value stays NULL while client data is
--                           UNKNOWN. No client-specific or fake government/
--                           business identifiers are inserted anywhere.
--
-- NO data is seeded here on purpose: the row is materialized lazily by the
-- BusinessProfileService with PENDING defaults and all-NULL client fields.
-- The table stays intentionally small — invoice / invoice-item / credit-note
-- / tax-line / HSN-master tables belong to later phases.

CREATE TYPE "GSTRegistrationStatus" AS ENUM ('PENDING', 'REGISTERED', 'NOT_REGISTERED');

CREATE TYPE "PricingTaxMode" AS ENUM ('PENDING', 'INCLUSIVE', 'EXCLUSIVE');

CREATE TABLE "business_profiles" (
    "id" INTEGER NOT NULL,
    "legal_name" TEXT,
    "trade_name" TEXT,
    "gstin" TEXT,
    "pan" TEXT,
    "address_line1" TEXT,
    "address_line2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "state_code" TEXT,
    "pincode" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "gst_registration_status" "GSTRegistrationStatus" NOT NULL DEFAULT 'PENDING',
    "pricing_tax_mode" "PricingTaxMode" NOT NULL DEFAULT 'PENDING',
    "b2b_enabled" BOOLEAN,
    "e_invoicing_enabled" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_profiles_pkey" PRIMARY KEY ("id")
);