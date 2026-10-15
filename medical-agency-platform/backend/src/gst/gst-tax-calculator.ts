import Decimal from "decimal.js";
import {
  GstValidationError,
  TAXABILITY_VALUES,
  TAX_MODE_VALUES,
  type GstDocumentResult,
  type GstLineResult,
  type Money,
  type TaxCalculationInput,
} from "./gst-tax-types";

/**
 * GST TAX CALCULATION ENGINE (Phase 5.6) — a pure, deterministic calculator.
 *
 * This module is a calculation LIBRARY ONLY. It has NO dependency on Prisma,
 * HTTP, controllers, auth, browser state, or the database. Every required
 * value is handed in explicitly. It NEVER reads a rate master, NEVER infers a
 * rate/HSN/place of supply, and NEVER uses a default GST rate.
 *
 * CRITICAL SAFETY RULE — when a required production input is PENDING (PENDING
 * taxability, missing GST rate, missing seller state, missing place of
 * supply) the engine FAILS EXPLICITLY with `GstValidationError`. It never
 * silently assumes 5% / 18% / 0% or intra/inter-state.
 *
 * ---------------------------------------------------------------------------
 * DECIMAL & ROUNDING POLICY (documented, exact)
 * ---------------------------------------------------------------------------
 * - All arithmetic uses `decimal.js` (`Decimal`), the same library Prisma's
 *   `Decimal` wraps. JS floating-point is NEVER used for money.
 * - Monetary precision: TWO decimal places (paise) — the app-wide money
 *   convention (see `payments/money.ts`).
 * - Rounding: ROUND_HALF_UP, applied EXPLICITLY to each monetary component in
 *   this fixed order:
 *     1. line taxable/gross base  -> round2(price x quantity)
 *     2. GST                      -> round2(taxable base x rate / 100)
 *     3. component split (intra)  -> cgst = round2(gst / 2);
 *                                    sgst = gst - cgst   (sgst absorbs the
 *                                    half-paise remainder so cgst+sgst === gst)
 *     4. line total               -> round2(taxable + cgst + sgst + igst + cess)
 * - Rates are NOT rounded — they are consumed exactly as supplied. Quantity is
 *   NOT rounded — consumed exactly, must be >= 0.
 *
 * FORMULAS
 * - EXCLUSIVE:  taxableAmount = round2(price x qty);   gst = round2(taxable x rate/100)
 * - INCLUSIVE:  grossAmount   = round2(price x qty);   taxableAmount = round2(gross/(1 + rate/100));
 *               gst = round2(grossAmount - taxableAmount)      (so taxable + gst === gross)
 * - INTRA (sellerState === posState):  cgst = round2(gst/2); sgst = gst - cgst; igst = 0
 * - INTER (sellerState != posState):   igst = gst; cgst = 0; sgst = 0
 * - CESS (optional): cess = round2(taxableAmount x cessRate / 100) ONLY when
 *   cessRate supplied AND line is TAXABLE; otherwise 0. No default rate.
 */

const MONEY_DECIMALS = 2;
const ROUND_MODE = Decimal.ROUND_HALF_UP;
const ZERO = new Decimal(0);
const PERCENT_DIVISOR = new Decimal(100);
const PENDING_SENTINELS = new Set(["", "pending"]);

const roundMoney = (value: Money): Money => value.toDecimalPlaces(MONEY_DECIMALS, ROUND_MODE);

function toDecimal(value: unknown, code: GstValidationError["code"]): Money {
  if (value === null || value === undefined || value === "") {
    throw new GstValidationError(code, `Value is required but was ${value === "" ? "empty" : "missing"}`);
  }
  const parsed = value instanceof Decimal ? value : new Decimal(value as Parameters<typeof Decimal>[0]);
  if (!parsed.isFinite()) {
    throw new GstValidationError(code, `Value must be a finite number, got: ${String(value)}`);
  }
  return parsed;
}

function toStateCodeOrThrow(value: string | null | undefined, code: GstValidationError["code"]): string {
  const normalized = (value ?? "").trim();
  if (!normalized || PENDING_SENTINELS.has(normalized.toLowerCase())) {
    throw new GstValidationError(code, `State code is required and must not be PENDING/blank — never guessed`);
  }
  return normalized;
}

function toTaxMode(value: unknown): TaxCalculationInput["taxMode"] {
  if (typeof value !== "string" || !TAX_MODE_VALUES.includes(value as TaxCalculationInput["taxMode"])) {
    throw new GstValidationError(
      "INVALID_TAX_MODE",
      `Tax mode must be one of ${TAX_MODE_VALUES.join(", ")}, got: ${JSON.stringify(value)}`,
    );
  }
  return value as TaxCalculationInput["taxMode"];
}

function toTaxability(value: unknown): TaxCalculationInput["taxability"] {
  if (typeof value !== "string" || !TAXABILITY_VALUES.includes(value as TaxCalculationInput["taxability"])) {
    throw new GstValidationError(
      "INVALID_TAXABILITY",
      `Taxability must be one of ${TAXABILITY_VALUES.join(", ")}, got: ${JSON.stringify(value)}`,
    );
  }
  return value as TaxCalculationInput["taxability"];
}

/**
 * Validates raw input and returns normalized primitives. Used by
 * `calculateGstLine`; kept separate so callers can dry-run validation.
 * Throws `GstValidationError` with a precise code on the first problem.
 */
export function validateGstLineInput(input: TaxCalculationInput): void {
  normalizeGstLine(input);
}

interface NormalizedGstLine {
  price: Money;
  quantity: Money;
  taxMode: TaxCalculationInput["taxMode"];
  gstRate: Money | undefined;
  taxability: TaxCalculationInput["taxability"];
  sellerStateCode: string | undefined;
  placeOfSupplyStateCode: string | undefined;
  cessRate: Money | undefined;
}

function normalizeGstLine(input: TaxCalculationInput): NormalizedGstLine {
  if (input === null || typeof input !== "object") {
    throw new GstValidationError("INVALID_TAXABILITY", "Input must be an object");
  }

  const price = toDecimal(input.price, "INVALID_PRICE");
  if (price.isNegative()) {
    throw new GstValidationError("INVALID_PRICE", `Price must not be negative, got: ${price.toString()}`);
  }

  const quantity = toDecimal(input.quantity, "INVALID_QUANTITY");
  if (quantity.isNegative()) {
    throw new GstValidationError("INVALID_QUANTITY", `Quantity must not be negative, got: ${quantity.toString()}`);
  }

  const taxMode = toTaxMode(input.taxMode);

  const taxability = toTaxability(input.taxability);
  if (taxability === "PENDING") {
    throw new GstValidationError(
      "PENDING_TAXABILITY",
      "Taxability is PENDING — GST cannot be calculated until the classification is authoritative",
    );
  }

  const isTaxable = taxability === "TAXABLE";

  let gstRate: Money | undefined;
  if (isTaxable) {
    if (input.gstRate === null || input.gstRate === undefined || input.gstRate === "") {
      throw new GstValidationError(
        "MISSING_GST_RATE",
        "A TAXABLE line requires an explicit gstRate — no default rate is ever assumed",
      );
    }
    gstRate = toDecimal(input.gstRate, "INVALID_GST_RATE");
    if (gstRate.isNegative()) {
      throw new GstValidationError("INVALID_GST_RATE", `GST rate must not be negative, got: ${gstRate.toString()}`);
    }
  }

  let sellerStateCode: string | undefined = undefined;
  let placeOfSupplyStateCode: string | undefined = undefined;
  if (isTaxable) {
    sellerStateCode = toStateCodeOrThrow(input.sellerStateCode, "MISSING_SELLER_STATE");
    placeOfSupplyStateCode = toStateCodeOrThrow(input.placeOfSupplyStateCode, "MISSING_PLACE_OF_SUPPLY");
  }

  let cessRate: Money | undefined;
  if (input.cessRate !== null && input.cessRate !== undefined && input.cessRate !== "") {
    cessRate = toDecimal(input.cessRate, "INVALID_CESS_RATE");
    if (cessRate.isNegative()) {
      throw new GstValidationError("INVALID_CESS_RATE", `Cess rate must not be negative, got: ${cessRate.toString()}`);
    }
  }

  return {
    price,
    quantity,
    taxMode,
    gstRate,
    taxability,
    sellerStateCode,
    placeOfSupplyStateCode,
    cessRate,
  };
}

/**
 * Computes GST for a single line. Pure — no I/O. Throws `GstValidationError`
 * when required policy/data is missing or PENDING.
 */
export function calculateGstLine(input: TaxCalculationInput): GstLineResult {
  const n = normalizeGstLine(input);
  const { price, quantity, taxMode, taxability } = n;

  const grossAmount = roundMoney(price.times(quantity));
  const isTaxable = taxability === "TAXABLE";

  if (!isTaxable) {
    const zero = ZERO;
    return {
      taxability,
      taxMode,
      gstRate: null,
      cessRate: null,
      grossAmount,
      taxableAmount: grossAmount,
      gst: zero,
      cgst: zero,
      sgst: zero,
      igst: zero,
      cess: zero,
      lineTotal: grossAmount,
      sellerStateCode: null,
      placeOfSupplyStateCode: null,
    };
  }

  const gstRate = n.gstRate!;

  let taxableAmount: Money;
  let gst: Money;
  if (taxMode === "EXCLUSIVE") {
    taxableAmount = grossAmount;
    gst = roundMoney(taxableAmount.times(gstRate).div(PERCENT_DIVISOR));
  } else {
    // INCLUSIVE: price already includes GST. Carve the taxable base out.
    const divisor = new Decimal(1).plus(gstRate.div(PERCENT_DIVISOR));
    taxableAmount = roundMoney(grossAmount.div(divisor));
    gst = roundMoney(grossAmount.minus(taxableAmount));
  }

  const intraState = n.sellerStateCode === n.placeOfSupplyStateCode;

  let cgst: Money;
  let sgst: Money;
  let igst: Money;
  if (intraState) {
    cgst = roundMoney(gst.div(2));
    sgst = roundMoney(gst.minus(cgst));
    igst = ZERO;
  } else {
    cgst = ZERO;
    sgst = ZERO;
    igst = gst;
  }

  const cess = n.cessRate === undefined ? ZERO : roundMoney(taxableAmount.times(n.cessRate).div(PERCENT_DIVISOR));

  const lineTotal = roundMoney(taxableAmount.plus(cgst).plus(sgst).plus(igst).plus(cess));

  return {
    taxability,
    taxMode,
    gstRate,
    cessRate: n.cessRate ?? null,
    grossAmount,
    taxableAmount,
    // gst === cgst + sgst (intra) or igst (inter) — recomputed here from split
    // components so the single invariant `gst == cgst+sgst+igst` holds by value.
    gst: cgst.plus(sgst).plus(igst),
    cgst,
    sgst,
    igst,
    cess,
    lineTotal,
    sellerStateCode: n.sellerStateCode ?? null,
    placeOfSupplyStateCode: n.placeOfSupplyStateCode ?? null,
  };
}

/**
 * Aggregates line results into a document total. Pure — no I/O.
 *
 * Invariants (exact, verified in tests):
 *   doc.taxableAmount == sum(line.taxableAmount)
 *   doc.cgst         == sum(line.cgst)
 *   doc.sgst         == sum(line.sgst)
 *   doc.igst         == sum(line.igst)
 *   doc.cess         == sum(line.cess)
 *   doc.gst          == sum(line.gst)          == doc.cgst + doc.sgst + doc.igst
 *   doc.lineTotal    == doc.taxable + doc.cgst + doc.sgst + doc.igst + doc.cess
 *                    == sum(line.lineTotal)
 *
 * An empty document produces all-zero totals (valid, deterministic).
 */
export function calculateGstDocument(inputs: readonly TaxCalculationInput[]): GstDocumentResult {
  const lines = inputs.map(calculateGstLine);
  const sum = (pick: (line: GstLineResult) => Money): Money =>
    roundMoney(lines.reduce((acc, line) => acc.plus(pick(line)), ZERO));

  const taxableAmount = sum((l) => l.taxableAmount);
  const cgst = sum((l) => l.cgst);
  const sgst = sum((l) => l.sgst);
  const igst = sum((l) => l.igst);
  const cess = sum((l) => l.cess);
  const gst = sum((l) => l.gst);
  const grossAmount = sum((l) => l.grossAmount);
  const lineTotal = roundMoney(taxableAmount.plus(cgst).plus(sgst).plus(igst).plus(cess));

  return { lines, grossAmount, taxableAmount, cgst, sgst, igst, gst, cess, lineTotal };
}

/** Zero instance reused for identity-safe comparisons. */
export const GST_ZERO = ZERO;