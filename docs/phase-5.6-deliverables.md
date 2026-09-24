# Phase 5.6 — GST Tax Calculation Engine — Deliverables

**Date:** 2026-09-22
**Status:** Complete — implemented, unit-tested, build/schema verified. No DB migration, no database writes, no client tax policy activated, no public endpoint.

## 1. Engine Architecture

A **pure, deterministic calculation library** — no Prisma, no HTTP, no controllers, no auth, no browser state, no database reads. Every required value is supplied explicitly by the caller.

```
backend/src/gst/
├── gst-tax-types.ts         # Input/output types, Taxability/TaxMode unions, GstValidationError
├── gst-tax-calculator.ts    # calculateGstLine / calculateGstDocument / validateGstLineInput
├── gst-tax-calculator.spec.ts  # 45 unit tests (test matrix + invariants)
└── index.ts                 # public barrel
```

No Nest module, no controller, no DI — this is intentionally a leaf so the future invoice/order layer can `import { calculateGstLine }` directly and remain fully deterministic. The ONLY external dependency is `decimal.js` (`^10.6.0`, dev-types `@types/decimal.js`) — the exact decimal engine Prisma's `Decimal` wraps, imported directly so the pure layer does NOT depend on the Prisma client package. (Package.json/lockfile change only; schema untouched.)

## 2. Input Model

```ts
interface TaxCalculationInput {
  price: string | number;          // unit price; meaning depends on taxMode
  quantity: string | number;       // line quantity, >= 0, consumed exactly
  taxMode: "INCLUSIVE" | "EXCLUSIVE";
  gstRate?: string | number | null;   // REQUIRED for TAXABLE; may be 0; never defaulted
  taxability: "PENDING" | "TAXABLE" | "EXEMPT" | "NIL_RATED" | "NON_TAXABLE";
  sellerStateCode?: string | null;    // REQUIRED for TAXABLE
  placeOfSupplyStateCode?: string | null; // REQUIRED for TAXABLE
  cessRate?: string | number | null;  // optional; no default; calculated only when supplied
}
```

- A `PENDING` **taxability** is a hard error — no rate/state is ever assumed.
- `"PENDING"` or blank/whitespace **state codes** are treated as missing → error for TAXABLE lines.
- **Missing `gstRate` for `TAXABLE` is an error** — `0` is only honored when explicitly passed.

**Engine API**
- `calculateGstLine(input): GstLineResult` — throws `GstValidationError` on invalid/pending input.
- `calculateGstDocument(inputs[]): GstDocumentResult` — aggregates line results exactly.
- `validateGstLineInput(input): void` — dry-run validation.

## 3. Tax Modes

| Mode | Meaning of `price` |
| --- | --- |
| `EXCLUSIVE` | Price is GST-EXCLUDED (the taxable unit price). GST is added on top. |
| `INCLUSIVE` | Price is GST-INCLUDED (the gross unit price). GST is carved out. |

`TAX_MODE_VALUES = ["INCLUSIVE", "EXCLUSIVE"]` — anything else → `INVALID_TAX_MODE`. The two formulas are never mixed.

## 4. Taxability Semantics

| Classification | Behavior |
| --- | --- |
| `PENDING` | **Error** (`PENDING_TAXABILITY`) — no tax computed, ever. |
| `TAXABLE` | Tax computed from explicit `gstRate`; states mandatory; optional cess applies. |
| `NIL_RATED` | All GST components + cess are `0` regardless of supplied rate; states NOT required (no tax to determine). |
| `EXEMPT` | Same zero-tax semantics as NIL_RATED. |
| `NON_TAXABLE` | Same zero-tax semantics; a supplied `cessRate` is ignored (classification wins). |

`ZERO_TAX_CLASSIFICATIONS = [EXEMPT, NIL_RATED, NON_TAXABLE]`. These exist "where represented" per the classification enum; the engine never interprets a missing rate as 0 for `TAXABLE`.

## 5. Inclusive Formula (price already includes GST)

```
grossAmount   = ROUND2(price × quantity)
taxableAmount = ROUND2(grossAmount / (1 + gstRate/100))
gst           = ROUND2(grossAmount − taxableAmount)
```
By construction `taxableAmount + gst === grossAmount` exactly (compact invariant: *taxable + taxes = rounded gross total*).

## 6. Exclusive Formula (price excludes GST)

```
taxableAmount = ROUND2(price × quantity)          // === grossAmount
gst           = ROUND2(taxableAmount × gstRate/100)
```

## 7. Intra-State Formula

Applied when `sellerStateCode === placeOfSupplyStateCode`:

```
cgst = ROUND2(gst / 2)
sgst = gst − cgst        // sgst absorbs the half-paise remainder
igst = 0
```
`cgst + sgst === gst` is exact (never 1-paise drift). CGST/SGST and IGST are **never** computed simultaneously.

## 8. Inter-State Formula

Applied when `sellerStateCode !== placeOfSupplyStateCode`:

```
igst = gst
cgst = 0
sgst = 0
```

## 9. Rounding Policy (documented, exact order)

- **Precision:** 2 decimal places (paise) — the app-wide money convention (`payments/money.ts`).
- **Mode:** `ROUND_HALF_UP` (`Decimal.ROUND_HALF_UP`), applied **explicitly** per component.
- **Fixed order:** (1) line base `ROUND2(price×qty)` → (2) GST `ROUND2(base×rate/100)` (or inclusive carve-out) → (3) intra split `ROUND2(gst/2)` then `sgst = gst − cgst` → (4) line total `ROUND2(taxable + cgst + sgst + igst + cess)`.
- **Rates are NOT rounded** (consumed exactly, e.g. `12.5`, `0.25`, `0.1`). **Quantity is NOT rounded** (consumed exactly, ≥ 0).
- Document totals are the exact sums of already-rounded line components.
- Walked example (intra, 1.25 × 50%): gst `0.625 → 0.63`; cgst `0.63/2 = 0.315 → 0.32`; sgst `0.63 − 0.32 = 0.31`; total `1.88`.

## 10. Decimal Strategy

- All arithmetic on `decimal.js` (`Decimal`) — IDENTICAL library to Prisma's `Decimal`, never JS floats. Documented: `new Decimal("0.1").plus("0.2").toString()` is `"0.3"`.
- Money type: `Money = InstanceType<typeof Decimal>`. Values normalized via `new Decimal(value)`; `NaN`/`Infinity` rejected as validation errors.
- Deterministic + property-tested across rate/state/mode sweeps.

## 11. Error Behavior

`GstValidationError extends Error` with machine-readable `.code`. **The engine never fails silently and never defaults** (no assumed 5% / 18% / 0% / intra / inter).

| Code | Trigger |
| --- | --- |
| `PENDING_TAXABILITY` | taxability `PENDING` |
| `MISSING_GST_RATE` | `TAXABLE` without an explicit rate |
| `INVALID_GST_RATE` | non-finite or negative rate |
| `INVALID_CESS_RATE` | non-finite or negative cess rate |
| `MISSING_SELLER_STATE` | `TAXABLE` with blank/`PENDING` seller state |
| `MISSING_PLACE_OF_SUPPLY` | `TAXABLE` with blank/`PENDING` place of supply |
| `INVALID_PRICE` | missing, non-finite, or negative price |
| `INVALID_QUANTITY` | missing, non-finite, or negative quantity |
| `INVALID_TAX_MODE` | taxMode not in `{INCLUSIVE, EXCLUSIVE}` |
| `INVALID_TAXABILITY` | taxability not in the five-value enum |

## 12. Invariants (verified in tests)

- Exclusive: `grossAmount === taxableAmount` and `lineTotal === taxable + cgst + sgst + igst + cess`.
- Inclusive: `taxableAmount + gst === grossAmount` (rounded); `lineTotal === taxable + taxes` = `grossAmount + cess`.
- Always: `gst === cgst + sgst + igst`; `igst !== 0 ⇒ cgst == 0 ∧ sgst == 0`.
- Document: `doc.field === Σ line.field` for taxable/cgst/sgst/igst/cess/gst/gross; `doc.lineTotal === doc.taxable + doc.cgst + doc.sgst + doc.igst + doc.cess === Σ line.lineTotal`.
- No component is ever negative.

## 13. Test Matrix & Results

| # | Requirement | Status |
| --- | --- | --- |
| 1 | Exclusive taxable intra-state | PASS |
| 2 | Exclusive taxable inter-state | PASS |
| 3 | Inclusive taxable intra-state | PASS |
| 4 | Inclusive taxable inter-state | PASS |
| 5 | Quantity > 1 | PASS |
| 6 | GST rate with decimal precision (12.5%, 0.25%) | PASS |
| 7 | Zero-rate `TAXABLE` (explicit 0) | PASS |
| 8 | NIL-rated | PASS |
| 9 | Exempt | PASS |
| 10 | Non-taxable | PASS |
| 11 | Missing GST rate for taxable → error | PASS |
| 12 | Missing seller state → error | PASS |
| 13 | Missing POS state → error | PASS |
| 14 | PENDING taxability → error | PASS |
| 15 | Negative price → error | PASS |
| 16 | Negative quantity → error | PASS |
| 17 | Negative GST rate → error | PASS |
| 18 | Invalid tax mode → error | PASS |
| 19 | Same-state comparison | PASS |
| 20 | Different-state comparison | PASS |
| 21 | CGST+SGST never coexist with IGST (sweep) | PASS |
| 22 | Decimal precision / floating-point regression | PASS |
| 23 | Explicit rounding (half-up, odd-paisa split) | PASS |
| 24 | Document totals = sum of line results | PASS |
| 25 | Empty document behavior | PASS |
| 26 | Very small monetary values | PASS |
| 27 | Large monetary values (7,283,950,551) | PASS |
| 28 | Cess behavior (optional, explicit, no default) | PASS |

Extra coverage: error instance-typed; `validateGstLineInput` parity; non-finite inputs; `"PENDING"`-string state codes; blank/whitespace states; zero price/quantity; number-vs-string inputs resolve identically; determinism (deep equality across repeats); zero-tax lines don't require states/rate; supplied rate + cess ignored on non-taxable lines.

- New suite: `gst-tax-calculator.spec.ts` — **45 tests PASS**.
- Full backend suite: **504 → 549 passing** (30 suites, was 29) — **+45 new**. No existing test changed or weakened.

## 14. Confirmation: NO Database Migration

- **No migration was required and none was created.** `npx prisma migrate status` → "17 migrations … Database schema is up to date!" `npx prisma validate` ✓.
- **`backend/prisma/schema.prisma` is UNCHANGED.** The engine is a pure service + types + tests.
- New dependency `decimal.js` (runtime, backend) + `@types/decimal.js` (dev) — package.json/lockfile only.
- The GST engine **never writes to the database** — it touches none of: `Medicine`, `MedicineTaxClassification`, `ShopMedicine`, `Order`, `OrderItem`, `Payment`, `InventoryBatch`, `StockMovement`, `BusinessProfile`, `CustomerBillingProfile`, `OrderBillingSnapshot`.

## 15. Confirmation: NO Client Tax Policy Activated

- No GST rates, HSN codes, seller GSTIN/state, `pricingTaxMode`, or B2B flags were populated anywhere. `MedicineTaxClassification` remains **0 rows** (verified).
- `BusinessProfile` remains all-`NULL`/PENDING; `CustomerBillingProfile` = 0 rows; `OrderBillingSnapshot` = 0 rows; no orders/payments/inventory exist.
- The engine is **capable** of receiving real values later but is wired to nothing — no invoice/order code calls it yet, and there is **no** public endpoint (`POST /api/tax/calculate` does NOT exist).

## 16. Known Limitations

- Rates and HSNs are still client-pending; the engine refuses to run until authoritative inputs exist (`PENDING`/missing → `GstValidationError`).
- Cess is supported minimally (flat percent on taxable base, not split) but is unused until the client/CA supplies the policy — it never applies a default rate.
- The engine computes circularly *correct* splits but GST law also has tax-collector/aggregator edge rules; none are modeled (out of scope, per spec).
- State codes are compared verbatim (trimmed); mapping of GST state codes to names/jurisdictions remains client-data work.
- `calculateGstDocument` is a pure aggregation — it does not create invoices, series, numbering, PDFs, or IRN/QR.

## 17. Recommended Next Phase

- **Activate at invoice-generation time:** invoice service calls `calculateGstLine` per immutable `OrderItem` (prices already snapshot at order time) + the `OrderBillingSnapshot` (seller/buyer/POS frozen in Phase 5.5) + `MedicineTaxClassification` (HSN/rate from Phase 5.4), passing explicit rates/states IN from those tables. No table is written by the engine itself.
- Requires the client/CA decisions below before any production invoice is produced.
- Swap in client-confirmed values: real GSTIN/seller state, per-medicine HSN+GST rates, `pricingTaxMode` (inclusive/exclusive) — the engine consumes them, it does not guess them.

## Regression, Build, and Audit Results

- Backend full suite: **549 passing** (30 suites). Backend `npm run build` (nest + tsc) ✓.
- `npx prisma validate` ✓ — schema valid; `migrate status` up to date (17 migrations, unchanged).
- Frontend (untouched this phase): `npx tsc --noEmit` ✓, `next build` ✓, `next lint` ✓ (0 warnings/errors).
- Data verification (pre/post identical): manufacturers 7,648 · medicines 253,973 · users 11 · import_batches 1 · business_profiles 1 · all commerce & snapshot/tax grids **0**.

## Files Created / Modified

**Backend — new (this phase):**
- `backend/src/gst/gst-tax-types.ts`
- `backend/src/gst/gst-tax-calculator.ts`
- `backend/src/gst/gst-tax-calculator.spec.ts`
- `backend/src/gst/index.ts`

**Backend — modified (this phase):**
- `backend/package.json` (+ `decimal.js`, + `@types/decimal.js`) — dependency only, no migration
- (root) `package-lock.json`
- `docs/phase-5.6-deliverables.md` (this file)

**Unchanged:** `backend/prisma/schema.prisma`, all migrations, all prior src files, all frontend code. No commit made; nothing staged.

## Unresolved Client Dependencies (unchanged, still pending)

- GST registration status / GSTIN (seller).
- Per-medicine HSN + GST rates (and cess policy if any).
- GST-inclusive vs GST-exclusive pricing (`pricingTaxMode`).
- B2C vs B2B handling.
- CA confirmation regarding GST/e-invoicing.

**Stopping after Phase 5.6 — Phase 5.7 is not started.**