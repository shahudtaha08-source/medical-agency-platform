-- Additive migration: Order status workflow (Phase 3.6A)
--
-- Appends the workflow statuses to the existing OrderStatus enum.
-- No existing table, column, index, constraint, enum value, or data row is
-- modified, replaced, or dropped — strictly additive ALTER TYPE ... ADD VALUE.
-- PENDING keeps its ordinal position, so existing rows need no rewrite.

ALTER TYPE "OrderStatus" ADD VALUE 'CONFIRMED';
ALTER TYPE "OrderStatus" ADD VALUE 'PROCESSING';
ALTER TYPE "OrderStatus" ADD VALUE 'READY';
ALTER TYPE "OrderStatus" ADD VALUE 'COMPLETED';
ALTER TYPE "OrderStatus" ADD VALUE 'CANCELLED';