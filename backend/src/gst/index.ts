/**
 * GST Tax Calculation Engine — public barrel (Phase 5.6).
 *
 * Pure calculation layer: `calculateGstLine`, `calculateGstDocument`,
 * `validateGstLineInput`, `GstValidationError`, and the input/output types.
 * No HTTP endpoint, no Prisma access, no DB writes — consumed later by the
 * invoice/order application code.
 */
export * from "./gst-tax-types";
export * from "./gst-tax-calculator";