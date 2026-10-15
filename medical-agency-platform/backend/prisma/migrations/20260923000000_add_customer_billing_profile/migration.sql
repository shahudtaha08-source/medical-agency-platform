-- Additive migration: Customer Billing Profile foundation (Phase 5.3)
--
-- Creates ONLY the customer-entered billing capture table plus its 1:1
-- relation to users. No existing table, column, index, constraint, enum
-- value, or data row is touched.
--
--   customer_billing_profiles
--     - one row per user (UNIQUE user_id FK) — never a public directory
--     - every billing field is NULLABLE (GSTIN / business details are NOT
--       mandatory; a B2C customer may never provide them)
--     - userId is derived server-side from the JWT — the table is reached
--       only through the authenticated customer's own endpoint
--
-- NO data is seeded here: the table stays empty until a customer actually
-- saves billing information. Orders/OrderItems are NOT modified and no
-- snapshot of this table is written onto them in this phase. No
-- tax/invoice/HSN/GST-rate structures are created — those belong to later
-- phases.

CREATE TABLE "customer_billing_profiles" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "full_name" TEXT,
    "business_name" TEXT,
    "gstin" TEXT,
    "address_line1" TEXT,
    "address_line2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "state_code" TEXT,
    "pincode" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_billing_profiles_pkey" PRIMARY KEY ("id")
);

-- Exactly one billing profile per user (the only index needed — the unique
-- constraint already serves the user_id lookup path).
CREATE UNIQUE INDEX "customer_billing_profiles_user_id_key" ON "customer_billing_profiles"("user_id");

ALTER TABLE "customer_billing_profiles" ADD CONSTRAINT "customer_billing_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;