# Phase 5.4 — Medicine HSN + GST Classification Foundation — Deliverables

**Date:** 2026-09-22
**Status:** Complete — implemented, tested, smoke-verified, DB verified.

## 1. Decisions & Rationale (the key choice: fields-on-Medicine vs separate table)

**Decision: a separate 1:1 `MedicineTaxClassification` table** (`medicine_tax_classifications`), keyed on the MASTER `Medicine`, instead of adding nullable tax columns directly to `medicines`.

Rationale:

| Concern | Fields on `medicines` | Separate 1:1 table (chosen) |
| --- | --- | --- |
| Impact on the 253,973-row `medicines` table | ALTERs a 253,973-row production table (adds columns) | medicines table is **untouched** — zero impact |
| Backfill necessity | Columns would exist on every row; NULL-by-default still needed | Table is **empty at migration time**, zero backfill possible or needed |
| "No fake HSN/GST values" guarantee | Depends on nobody filling the columns | Strongest form: a medicine with no row has literally no tax data anywhere |
| UNKNOWN/PENDING readability | Requires a protocol (e.g., "null or PENDING means unknown", mixes tri-state) | Absence of a row = unclassified; saved row = classified data |
| Extensibility for later stages (rate master, versioning, exemption records) | Would accumulate columns/scaffolding on the core table | Isolated table can evolve without touching the catalog |
| Precedent | — | Matches the established Phase 5.2 / 5.3 pattern (lazy single-row/1:1 `upsert`, PENDING default, never invent data) |
| Delete cascade | — | `ON DELETE CASCADE` on medicine removal (consistent with `shop_medicines`) |

Because the classification is **1:1** per medicine, a `UNIQUE` index on `medicine_id` plus the FK is all that is needed — no separate find path.

### Secondary decisions
- **PENDING-by-default state machine.** New rows default to `PENDING`. `TAXABLE / EXEMPT / NIL_RATED / NON_TAXABLE` are set **only** from authoritative client/CA data. No invented values, ever.
- **Structural validation only.** HSN stored as 4/6/8 digits; GST/cess rate as 0–100, ≤2 decimals. The API does **not** verify HSNs against a government master, does **not** derive HSN from the medicine name, and **never** decides the "correct" rate (no "everything = 5%" / "= 18%" rule).
- **No commerce coupling.** Classification belongs to the master `Medicine` (the underlying SKU), **not** `ShopMedicine` (selling configuration). No tax is calculated: no CGST/SGST/IGST/CESS/invoice/credit-note logic exists.

## 2. Additive Migration Summary

| | |
| --- | --- |
| Migration | `backend/prisma/migrations/20260924000000_add_medicine_tax_classification/migration.sql` |
| Applied | `npx prisma migrate deploy` — 16 migrations now applied; `migrate status` = "Database schema is up to date!" |
| New enum | `TaxabilityStatus` = `PENDING, TAXABLE, EXEMPT, NIL_RATED, NON_TAXABLE` |
| New table | `medicine_tax_classifications` (id, medicine_id, hsn_code, gst_rate DECIMAL(5,2), taxability_status, cess_rate DECIMAL(5,2), created_at, updated_at) |
| Constraints/indexes | PK (id), `UNIQUE` index on `medicine_id`, FK → `medicines(id)` `ON UPDATE CASCADE ON DELETE CASCADE` |
| Datatype mapping | `gst_rate` / `cess_rate` → `numeric`; verified `information_schema` |

**The migration is purely additive.** It only `CREATE TYPE`s the enum and `CREATE TABLE`/index/FK for the new table. No existing table, column, index, constraint, enum value, or data row is altered, dropped, or re-typed.

## 3. Schema Changes (Prisma)

- `backend/prisma/schema.prisma`:
  - New enum `TaxabilityStatus`.
  - New model `MedicineTaxClassification` (mapped to `medicine_tax_classifications`, `medicineId @unique`, Decimal `(5,2)` fields, `taxability @default(PENDING)`).
  - `Medicine` gained one relation line: `medicineTaxClassification MedicineTaxClassification?` (additive; no column change).
- `prisma validate` ✓, `prisma generate` ✓.

## 4. Backend Endpoint Summary

New sub-resource of `/api/medicines` (part of the existing `MedicinesModule`):

- `GET   /api/medicines/:id/tax-classification` — read classification.
  - Returns `null` (JSON `{}` via supertest) when no classification is saved.
  - **Read is never materializing** — a GET does NOT create a row.
  - Missing medicine → `404`.
- `PATCH /api/medicines/:id/tax-classification` — save classification (STAFF/ADMIN).
  - Applies **exactly the supplied fields**; `undefined` = leave unchanged; `null` = clear field back to UNKNOWN.
  - Creates the row on first save with **only** the supplied fields + the route `:id` (taxability defaults to `PENDING` at the DB layer).
  - Empty payload → `400`. Malformed value / unknown field → `400`.
  - Missing medicine → `404` before any write.

Implemented in:
- `backend/src/medicines/tax-classification/medicine-tax-classification.controller.ts`
- `backend/src/medicines/tax-classification/medicine-tax-classification.service.ts`
- `backend/src/medicines/tax-classification/dto/update-medicine-tax-classification.dto.ts`
- Registered in `backend/src/medicines/medicines.module.ts`.

## 5. Authorization Matrix

| Caller | GET | PATCH |
| --- | --- | --- |
| Unauthenticated | `401` | `401` |
| CUSTOMER | `403` | `403` |
| STAFF | `200` / `404` | `200` / `400` / `404` |
| ADMIN | `200` / `404` | `200` / `400` / `404` |

- Controller-level `@UseGuards(JwtAuthGuard, RolesGuard)` + per-route `@Roles(Role.STAFF, Role.ADMIN)`; CUSTOMER deliberately absent.

## 6. DTO Validation Summary (`UpdateMedicineTaxClassificationDto`)

All fields optional (`undefined` = skip, `null` = clear):

| Field | Rule | Notes |
| --- | --- | --- |
| `hsnCode` | `@IsString` + `@Matches(/^(?:\d{4}|\d{6}|\d{8})$/)` | 4/6/8 digits, structural only |
| `gstRate` | `@IsNumber({ maxDecimalPlaces: 2 })` + `@Min(0)` + `@Max(100)` | structural only; never a business rule |
| `taxability` | `@IsEnum(TaxabilityStatus)` | not nullable; set `"PENDING"` explicitly to return to undecided |
| `cessRate` | `@IsNumber({ maxDecimalPlaces: 2 })` + `@Min(0)` + `@Max(100)` | optional |

**Ownership/anti-forgery:** There is **no** `medicineId`, `sellingPrice`, `mrp`, `manufacturerId`, `inventoryQuantity`, `orderId`, `userId`, `cgst`, `invoiceId`, or `isSaved` field — every one of those is an unknown key and is rejected `400` under the global `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`). The medicine is addressed **only** by the route `:id`.

## 7. Service Safety Properties

- **Never auto-assigns.** `find()` returns `null` when no row exists and does not persist anything; `update()` persists exactly the payload fields. The service cannot and does not invent HSN or GST values.
- **`medicine_tax_classifications` starts at 0 rows and grows lazily**, row-by-row, only when a STAFF/ADMIN saves data. All 253,973 existing medicines remain unclassified (`PENDING` by absence).
- **Master-medicine scope.** Writes go only to `medicine_tax_classifications`; the `medicines` table is touched for existence only (read). `ShopMedicine`, inventory, orders, payments, carts, suppliers, business profile, customer billing — never touched (verified by a Prisma access-tracking proxy test).
- `404` before any write on unknown medicine; `400` on empty patch.

## 8. Test Matrix (new in this phase)

| Suite | Cases | Result |
| --- | --- | --- |
| `medicine-tax-classification.service.spec.ts` | 19 (find 3, update 10, safety 6) | PASS |
| `update-medicine-tax-classification.dto.spec.ts` | 8 (valid 7, rejected 8, structure 3) — 18 assertions groups | PASS |
| `medicine-tax-classification.controller.spec.ts` | 4 (guard metadata, roles, no public variant, route path) | PASS |

Service cases cover: read returns saved row; read returns null and **never** materializes (upsert not called on GET); 404 on unknown medicine (GET & PATCH, before any write); create with exactly supplied fields (taxability PENDING by default); update-only-supplied-fields (untouched fields keep value); `null` clears; empty payload → 400; undefined skipped; route-`:id` keys the row; access-tracking proxy proves only `medicine` + `medicineTaxClassification` are touched.

DTO cases cover: all HSN shapes (4/6/8) accepted; NULL accepted; all 5 enum states; 0 rates accepted; empty payload valid at DTO layer (service rejects it); HSN 5/7/9/letter/space/empty/number rejected; rates out of range and >2 decimals rejected; enum values outside the five rejected; wrong primitives rejected; 13 unknown/legally-significant keys rejected via whitelist; no defaults declared; no "5% / 18% / 28%" rule baked in.

### Full suite counts
- Before: **449 passing** (Phase 5.3 end state).
- After: **480 passing**, 27 suites (was 26) — **+31 new**.
- `npm run build` (Nest) ✓.

## 9. Smoke Test Evidence (live, against real services + real DB)

Ran `smoke-medicine-tax.js` against the booted app + production catalog (used medicine id **1**):

| # | Call | Result | Expected |
| --- | --- | --- | --- |
| 1 | GET unauth | `401` | 401 |
| 2 | GET customer | `403` | 403 |
| 3 | GET staff (empty, no row) | `200`, body `{}` | 200 null |
| 4 | GET missing medicine (`/999999999/…`) | `404` | 404 |
| 5 | PATCH customer | `403` | 403 |
| 6 | PATCH empty body | `400` | 400 |
| 7 | PATCH `hsnCode: "30A4"` | `400` | 400 |
| 8 | PATCH `gstRate: 120` | `400` | 400 |
| 9 | PATCH `{ sellingPrice: 10, hsnCode }` | `400` | 400 |
| 10 | PATCH `{ hsnCode, gstRate: 12, taxability: TAXABLE, cessRate: 0 }` | `200` — created row, `taxability: TAXABLE`, `gstRate: 12` | 200 |
| 11 | PATCH `{ hsnCode: null }` | `200` — hsn `null`, `gstRate` kept `12` | 200, field-clear |
| 12 | GET staff (after save) | `200` — `taxability: TAXABLE` persisted | 200 |
| 13 | cleanup `deleteMany(medicineId=1)` | `1` row deleted | 1 |

After cleanup `medicine_tax_classifications` = **0 rows** again — the smoke row was removed; no invented tax data persists.

## 10. Schema Verification (post-migration, `information_schema` / `pg_*`)

- Columns: `id` (int, NOT NULL, identity), `medicine_id` (int, NOT NULL), `hsn_code` (text, NULL), `gst_rate` (numeric, NULL), `taxability_status` (enum, NOT NULL, default `'PENDING'`), `cess_rate` (numeric, NULL), `created_at` (NOT NULL, default now), `updated_at` (NOT NULL).
- Indexes: PK on `id`; **unique** on `medicine_id` (`medicine_tax_classifications_medicine_id_key`).
- Constraints: FK `medicine_id → medicines(id) ON UPDATE CASCADE ON DELETE CASCADE`.
- Enum `TaxabilityStatus`: `PENDING, TAXABLE, EXEMPT, NIL_RATED, NON_TAXABLE` (no invented categories).

## 11. Data Verification (pre/post — everything unchanged)

| Table | Pre-migration | Post-migration (after smoke cleanup) |
| --- | --- | --- |
| manufacturers | 7,648 | 7,648 |
| medicines | 253,973 | 253,973 |
| users | 11 | 11 |
| import_batches | 1 | 1 |
| business_profiles | 1 | 1 |
| customer_billing_profiles | 0 | 0 |
| **medicine_tax_classifications** | (table did not exist) | **0** |
| orders / order_items / payments / inventory_batches / stock_movements / shop_medicines / carts / cart_items / suppliers / app_meta | 0 each | 0 each |

- Classified ≥1 (non-PENDING, non-null) medicines: **0** — every one of the 253,973 medicines remains tax-unclassified, exactly as required.
- Backup (Phase 5.4 pre-migration): `backend/backup-pre-business-profile-2026-09-22T09-03-43-840Z.sql` (~170 MB).

## 12. Frontend Integration Points

| File | What changed |
| --- | --- |
| `frontend/src/types/medicine-tax-classification.ts` | `MedicineTaxClassification`, `MedicineTaxability` enum, `UpdateMedicineTaxClassificationInput` (no `medicineId`/commerce keys) |
| `frontend/src/services/medicine-tax-classification.service.ts` | GET/PATCH + human-safe error mapper (401/403/404/400) |
| `frontend/src/hooks/use-medicine-tax-classification.ts` | Query + update mutation (invalidate on save) |
| `frontend/src/components/medicine-tax-classification/medicine-tax-classification.tsx` | Compact editable card: pending state text, HSN/GST/cess/taxability controls, save-only-what-changed |
| `frontend/src/app/dashboard/medicines/medicine-detail-drawer.tsx` | Drawer (shared by `/staff/medicines`, `/admin/medicines`, legacy `/dashboard/medicines`) now renders the section **only** when the current user's role is STAFF/ADMIN |

- **Customer catalog isolation:** customers use their own `CustomerMedicineDetailDrawer`; additionally the section is gated client-side by role, and the backend enforces `403` regardless.
- Empty state shows: **"Tax classification pending client data."** — no placeholder/fake values ever rendered.
- Validation `npx tsc --noEmit` ✓, `next build` ✓ (emits staff/admin/dashboard medicines routes), `next lint` ✓ (0 warnings/errors).

## 13. Safety Checklist

- [x] Additive migration only — verified in the SQL: creates enum + table + index + FK, nothing else.
- [x] `medicine_tax_classifications` at **0 rows** post-migration; all 253,973 medicines remain unclassified.
- [x] No `prisma db push`, no `migrate resolve`, no historical-migration edits, no data reset.
- [x] No HSN or GST value is derived, guessed, or auto-assigned anywhere (API, import, UI).
- [x] No tax calculated (no CGST/SGST/IGST/CESS/invoice/credit notes).
- [x] Catalog import code unchanged — import remains tax-free.
- [x] STAFF/ADMIN-only endpoints; CUSTOMER 403, unauthenticated 401.
- [x] No `medicineId`/selling-price/inventory/payment/order field accepted in the DTO.
- [x] Service touches only `medicine_tax_classifications` + `medicines` (existence check).
- [x] Full backend suite 480 passing; backend `npm run build` OK; frontend tsc/build/lint OK.

## 14. Files Added or Modified

**Backend — new:**
- `backend/prisma/migrations/20260924000000_add_medicine_tax_classification/migration.sql`
- `backend/src/medicines/tax-classification/medicine-tax-classification.controller.ts`
- `backend/src/medicines/tax-classification/medicine-tax-classification.service.ts`
- `backend/src/medicines/tax-classification/dto/update-medicine-tax-classification.dto.ts`
- `backend/src/medicines/tax-classification/medicine-tax-classification.controller.spec.ts`
- `backend/src/medicines/tax-classification/medicine-tax-classification.service.spec.ts`
- `backend/src/medicines/tax-classification/dto/update-medicine-tax-classification.dto.spec.ts`

**Backend — modified:**
- `backend/prisma/schema.prisma` (enum + model + one relation line on `Medicine`)
- `backend/src/medicines/medicines.module.ts` (registered new controller + service)

**Frontend — new:**
- `frontend/src/types/medicine-tax-classification.ts`
- `frontend/src/services/medicine-tax-classification.service.ts`
- `frontend/src/hooks/use-medicine-tax-classification.ts`
- `frontend/src/components/medicine-tax-classification/medicine-tax-classification.tsx`

**Frontend — modified:**
- `frontend/src/app/dashboard/medicines/medicine-detail-drawer.tsx`

**Backup (not to be committed):**
- `backend/backup-pre-business-profile-2026-09-22T09-03-43-840Z.sql`

## 15. Notes for Phase 5.5 (next phase)

- The 1:1 table gives a clean seam for the next phase — e.g., an HSN/GST **rate master or reference** and per-medicine lookups — without another ALTER on `medicines`.
- The taxability enum is deliberately minimal; if a legal category is later needed (e.g., zero-rated vs nil-rated distinctions) add it via a **new additive migration**, not by repurposing numbers.
- Any phase that begins computing tax must decide where CGST/SGST/IGST disaggregation lives; it should NOT overload `MedicineTaxClassification` (that stays classification-only).
- Consider (with the client) whether an **import-time optional HSN/GST columns** in the client catalog should be supported — flagged, never auto-derived.

## 16. Known Limitations / Constraints

- HSN and GST values are **stored as entered**; the API does not (and will not) verify them against the GST portal or HSN master. Classification accuracy remains a client-data responsibility.
- `gst_rate`/`cess_rate` are single values; a future need for per-jurisdiction or split rates would require the rate-master layer, not this table.
- `taxability` can be set to `PENDING` explicitly (equivalent to unclassified); the API does not distinguish "never saved" from "explicitly reverted to PENDING" — absence of a row vs a PENDING row are two representations of the same state.