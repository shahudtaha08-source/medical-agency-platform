-- Additive migration: Payment foundation (Phase 4.1)
--
-- Creates ONLY the payment structures. No existing table, column, index,
-- constraint, enum value, or data row is touched.
--
--   PaymentStatus   — explicit + future-proof state machine
--   PaymentProvider — foundation sentinel MANUAL (no real gateway yet)
--   payments        — at most ONE payment per order (@unique order_id),
--                     amount derived server-side from Order.subtotal
--
-- Ordering semantics: payments reference orders ON DELETE RESTRICT (an
-- order that has a payment can never be deleted while that payment exists).

CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED');

CREATE TYPE "PaymentProvider" AS ENUM ('MANUAL');

CREATE TABLE "payments" (
    "id" SERIAL PRIMARY KEY,
    "order_id" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "provider" "PaymentProvider" NOT NULL DEFAULT 'MANUAL',
    "provider_payment_id" TEXT,
    "provider_order_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_order_id_key" UNIQUE ("order_id"),
    CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id")
      REFERENCES "orders"("id") ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE INDEX "payments_status_idx" ON "payments"("status");
CREATE INDEX "payments_provider_idx" ON "payments"("provider");