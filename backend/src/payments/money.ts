import { Decimal } from "@prisma/client/runtime/library";

/**
 * Money conversion helpers (Phase 4.2).
 *
 * Razorpay charges amounts in the SMALLEST currency unit (paise for INR):
 *   ₹100.50 → 10050
 * Conversions NEVER use floating-point arithmetic — all math is done on the
 * exact server-side Decimal record. `toPaise` rejects amounts that cannot be
 * represented exactly in paise (<2 decimals) and amounts outside the safe
 * integer range, so a rounding bug can never charge a customer a paisa more
 * or less than the authoritative order amount.
 */

const PAISE_PER_RUPEE = 100;

export function toPaise(amount: Decimal | number | string): number {
  const value = new Decimal(amount ?? NaN);

  if (!value.isFinite() || value.isNegative() || value.isZero()) {
    throw new RangeError("Payment amount must be a positive, finite number");
  }

  const scaled = value.times(PAISE_PER_RUPEE);
  if (!scaled.isInteger()) {
    throw new RangeError("Payment amount must not have more than 2 decimal places");
  }
  if (scaled.greaterThan(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Payment amount is outside the supported (paise) range");
  }

  return scaled.toNumber();
}