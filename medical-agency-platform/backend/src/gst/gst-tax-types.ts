import Decimal from "decimal.js";

/**
 * GST calculation — shared input/output types (Phase 5.6).
 *
 * PURE types only: the only runtime dependency is `decimal.js` (the same
 * library Prisma's `Decimal` wraps, imported directly here so the engine has
 * NO dependency on the Prisma client). No HTTP, no Nest injection. Values are
 * normalized to `decimal.js` before any arithmetic — never JS floats.
 */

/**
 * Mirrors the Prisma `TaxabilityStatus` enum (Phase 5.4), re-declared here so
 * the pure engine has NO dependency on the Prisma client.
 */
export const TAXABILITY_VALUES = [
  "PENDING",
  "TAXABLE",
  "EXEMPT",
  "NIL_RATED",
  "NON_TAXABLE",
] as const;
export type Taxability = (typeof TAXABILITY_VALUES)[number];

/**
 * Tax modes supported by the engine. No other modes exist.
 * - `EXCLUSIVE`: the quoted price does NOT include GST (GST is added on top).
 * - `INCLUSIVE`: the quoted price DOES include GST (GST is carved out).
 */
export const TAX_MODE_VALUES = ["INCLUSIVE", "EXCLUSIVE"] as const;
export type TaxMode = (typeof TAX_MODE_VALUES)[number];

/**
 * Classifications on which NO GST is ever charged. GST components are zero
 * regardless of rate/state inputs. Note: `PENDING` is deliberately absent —
 * PENDING is an error condition, not a zero-tax classification.
 */
export const ZERO_TAX_CLASSIFICATIONS: readonly Taxability[] = [
  "EXEMPT",
  "NIL_RATED",
  "NON_TAXABLE",
];

/**
 * Anything a caller may hand in for a monetary value. `decimal.js` resolves
 * string/number to exact decimals; strings are recommended for exactness.
 */
export type MoneyInput = string | number;

/**
 * Minimal explicit input for ONE taxable line. Every field must be supplied
 * explicitly by the caller — the engine never reads the database, never reads
 * browser/location data, never infers anything.
 */
export interface TaxCalculationInput {
  /**
   * Unit price. Interpretation depends on `taxMode`:
   * - EXCLUSIVE: the GST-EXCLUDED unit price (taxable unit price).
   * - INCLUSIVE: the GST-INCLUDED unit price (gross unit price).
   * Must be >= 0.
   */
  price: MoneyInput;
  /**
   * Line quantity. Must be >= 0. Consumed exactly (not rounded).
   */
  quantity: MoneyInput;
  /** `INCLUSIVE` or `EXCLUSIVE`. Anything else is a validation error. */
  taxMode: TaxMode;
  /**
   * GST rate in percent (e.g. `"5"`, `"18"`, `"12.5"`, `"0.25"`).
   * REQUIRED for `TAXABLE`; may be `0` (zero-rate taxable) but must be
   * explicitly present. Never read from a master/table/default.
   */
  gstRate?: MoneyInput | null;
  /**
   * Medicinal/non-medicinal taxability classification.
   * `PENDING` is a hard error — no tax is ever computed on a PENDING line.
   */
  taxability: Taxability;
  /**
   * Seller's GST state code (e.g. `"29"`). REQUIRED when `taxability` is
   * `TAXABLE`. `"PENDING"`/blank is treated as missing — never guessed.
   */
  sellerStateCode?: string | null;
  /**
   * Place of supply state code (e.g. `"29"`). REQUIRED when `taxability` is
   * `TAXABLE`. `"PENDING"`/blank is treated as missing — never guessed, never
   * inferred from pincode/phone/IP/browser.
   */
  placeOfSupplyStateCode?: string | null;
  /**
   * Optional Cess rate in percent. No default. Calculated ONLY when supplied
   * AND the line is `TAXABLE`; otherwise zero.
   */
  cessRate?: MoneyInput | null;
}

/** Decimal instance used for money — the engine's exact numeric type. */
export type Money = InstanceType<typeof Decimal>;

/**
 * Immutable result for one line. Every monetary value is a rounded `decimal.js`
 * instance with 2 decimal places (paise), EXCEPT rates which are returned
 * unrounded exactly as supplied.
 */
export interface GstLineResult {
  taxability: Taxability;
  taxMode: TaxMode;
  /** Exact rate as supplied (Decimal), `null` for zero-tax classifications. */
  gstRate: Money | null;
  cessRate: Money | null;
  /** Rounded `price × quantity`. */
  grossAmount: Money;
  /** Round2 of the GST-exclusive base. */
  taxableAmount: Money;
  /** Total GST = cgst + sgst (intra-state) or igst (inter-state). */
  gst: Money;
  cgst: Money;
  sgst: Money;
  igst: Money;
  cess: Money;
  /**
   * Final line amount = taxableAmount + cgst + sgst + igst + cess
   * (rounded components, never a re-derivation from floats).
   */
  lineTotal: Money;
  /** Normalized state codes as supplied (or null for zero-tax lines). */
  sellerStateCode: string | null;
  placeOfSupplyStateCode: string | null;
}

/**
 * Controlled domain error. The engine NEVER fails silently and NEVER falls
 * back to a default rate/state — every failure is an explicit throw with a
 * machine-readable `code`.
 */
export type GstErrorCode =
  | "INVALID_PRICE"
  | "INVALID_QUANTITY"
  | "INVALID_TAX_MODE"
  | "INVALID_TAXABILITY"
  | "PENDING_TAXABILITY"
  | "MISSING_GST_RATE"
  | "INVALID_GST_RATE"
  | "INVALID_CESS_RATE"
  | "MISSING_SELLER_STATE"
  | "MISSING_PLACE_OF_SUPPLY";

export class GstValidationError extends Error {
  readonly code: GstErrorCode;

  constructor(code: GstErrorCode, message: string) {
    super(message);
    this.name = "GstValidationError";
    this.code = code;
  }
}

/** Aggregated document result. Sums are exact sums of the rounded line values. */
export interface GstDocumentResult {
  lines: GstLineResult[];
  grossAmount: Money;
  taxableAmount: Money;
  cgst: Money;
  sgst: Money;
  igst: Money;
  gst: Money;
  cess: Money;
  /**
   * Document total = document taxableAmount + document CGST + SGST + IGST + cess.
   * Equal to sum(line.lineTotal) by construction (documented invariant).
   */
  lineTotal: Money;
}