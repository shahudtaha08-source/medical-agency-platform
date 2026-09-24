-- Additive migration: Razorpay payment provider (Phase 4.2)
--
-- Adds a SINGLE new enum value to PaymentProvider. Existing rows, tables,
-- columns, indexes, and other enum values are untouched. The value is
-- added via raw ALTER TYPE so it also works on Postgres < 12 (ADD VALUE
-- inside a transaction-blocked statement would otherwise fail on rollback).

ALTER TYPE "PaymentProvider" ADD VALUE 'RAZORPAY';