import type { Decimal } from "@prisma/client/runtime/library";

/**
 * Shared shop-pricing helpers.
 *
 * SINGLE SOURCE OF TRUTH for the customer-facing price: finalPrice is
 * computed server-side from ShopMedicine.sellingPrice and
 * ShopMedicine.discountPercent. Master Medicine.mrp is NEVER an input to
 * any function here — no code path in the backend may derive customer
 * pricing from MRP, InventoryBatch.sellingPrice, or client input.
 *
 * Decimal (Prisma) arithmetic is used throughout — never floating point —
 * and results are serialized as fixed 2-decimal strings, matching the
 * existing shop-catalog response convention.
 */

/** Compute finalPrice server-side. Returns the selling price as-is when no discount. */
export function computeFinalPrice(
  sellingPrice: Decimal,
  discountPercent: Decimal | null,
): string {
  if (!discountPercent || discountPercent.isZero()) {
    return sellingPrice.toFixed(2);
  }
  const discount = sellingPrice.mul(discountPercent).div(100);
  return sellingPrice.sub(discount).toFixed(2);
}
