/**
 * Pure stock-quantity calculations — deliberately has ZERO NestJS or Prisma
 * imports. This is what actually decides quantityBefore/quantityAfter for
 * stock-in, stock-out, and adjustment; the NestJS service
 * (stock-movements.service.ts) is a thin wrapper that calls these and
 * handles the DB transaction + HTTP exception mapping.
 *
 * Kept separate so the core business logic is testable in complete
 * isolation from the database/framework — see test/stock-movement-logic.test.ts,
 * which actually exercises this file against the exact scenario from the
 * task spec (100 -> +50 -> -30 -> -200 rejected -> adjust to 80).
 */

export class InvalidQuantityError extends Error {}
export class InsufficientStockError extends Error {}
export class BatchNotFoundError extends Error {}

export interface QuantityChange {
  quantityBefore: number;
  quantityAfter: number;
  delta: number;
}

export function computeStockIn(currentQuantity: number, requestedQuantity: number): QuantityChange {
  if (!Number.isInteger(requestedQuantity) || requestedQuantity <= 0) {
    throw new InvalidQuantityError("quantity must be a positive integer");
  }
  const quantityAfter = currentQuantity + requestedQuantity;
  return { quantityBefore: currentQuantity, quantityAfter, delta: requestedQuantity };
}

export function computeStockOut(currentQuantity: number, requestedQuantity: number): QuantityChange {
  if (!Number.isInteger(requestedQuantity) || requestedQuantity <= 0) {
    throw new InvalidQuantityError("quantity must be a positive integer");
  }
  if (requestedQuantity > currentQuantity) {
    throw new InsufficientStockError(
      `Insufficient stock: requested ${requestedQuantity}, available ${currentQuantity}`,
    );
  }
  const quantityAfter = currentQuantity - requestedQuantity;
  return { quantityBefore: currentQuantity, quantityAfter, delta: -requestedQuantity };
}

export function computeAdjustment(currentQuantity: number, targetQuantity: number): QuantityChange {
  if (!Number.isInteger(targetQuantity) || targetQuantity < 0) {
    throw new InvalidQuantityError("targetQuantity must be a non-negative integer");
  }
  const delta = targetQuantity - currentQuantity;
  return { quantityBefore: currentQuantity, quantityAfter: targetQuantity, delta };
}
