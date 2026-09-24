# Phase 5.7 — Immutable GST Invoice Foundation — Deliverables

**Date:** 2026-09-22
**Status:** Complete — implemented, unit-tested, build/schema verified, live smoke-tested against the dev database. One additive migration (18 migrations, DB up to date). No public invoice-create path, no auto-invoicing trigger, no client tax policy activated.

## 1. Scope

Establishes the invoice **data model**, an **internal transactional creation service**, a **read-only owner/staff/admin endpoint**, and a **minimal invoice display** in the order views. Invoicing is triggered **explicitly by the backend service call only** — no HTTP create route, no auto-trigger on payment/order completion. This phase does not produce PDF/download, e-invoice JSON, or any legally binding document artifact; it stores an immutable internal representation of a "pending confirmation" invoice.

```
backend/src/invoices/
├── invoice.service.ts        # Transactional createInvoiceForOrder + findWhereUserId + findByOrder
├── invoices.controller.ts    # GET /api/orders/:orderId/invoice (staff/admin read-only)
├── invoices.module.ts
├── invoice-numbering.ts      # financialYearFor / nextInvoiceNumber (atomic upsert counter)
├── invoice.service.spec.ts   # 38 unit tests
├── invoices.controller.spec.ts # 5 unit tests
└── invoice-numbering.spec.ts # 4 unit tests
```

## 2. Data Model (additive migration)

`schema.prisma` adds three models + `InvoiceTaxMode` enum. Money/rate columns are `DECIMAL(12,2)` / `DECIMAL(5,2)` and every non-null monetary field is written as an exactly-2-dp string (`toFixed(2)`).

**`Invoice`** — one per order (unique `orderId`):
- `id`, `orderId` (unique FK, RESTRICT), `invoiceNumber` (unique), `financialYear` (driver from date), `taxMode` (`InvoiceTaxMode`), `currency` ("INR"), `paymentId` (nullable FK — null until a payment exists),
- seller block (from `OrderBillingSnapshot`): `sellerName`/`sellerGstin`/`sellerStateCode`, `sellerStateName` (nullable),
- buyer block: `buyerName` (nullable), `buyerGstin` (nullable), `buyerStateCode`,
- `placeOfSupplyStateCode`, `issuedAt` (default now), `createdAt`, `updatedAt`,
- document amounts: `grossAmount`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `cessAmount`, `totalTax`, `totalAmount`,
- `invoice_items → InvoiceItem[]`.

**`InvoiceItem`** — immutable per-line copy of the commercial line + tax computation inputs:
- snapshot columns: `orderItemId`, `medicineId` (nullable), `medicineName`, `quantity`, `unitPrice`, `lineTotal`,
- pinned tax inputs → outputs: `gstRate`, `cessRate` (nullable), `hsnCode`, `taxability`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `cessAmount`, `totalTax`, `lineTotalAfterTax`.

**`InvoiceNumberCounter`** — `id (FY)`, `seq` — the ONLY numbering authority (see §5).

Relations added to existing models: `Order.invoices`, `Payment.invoice`, `OrderBillingSnapshot.invoice`, `MedicineTaxClassification.invoiceItemsImportSnapshot` (unused), `OrderItem.invoiceItem`.

### OrderItem schema-description fix (no migration)

Live `order_items` columns are `unit_price`/`line_total`; the Prisma model lacked `@map`, so Prisma emitted `unitPrice`/`lineTotal` column names → `P2021` on any order-item read/write (blocked the invoice happy path). Added `@map("unit_price")` / `@map("line_total")` to `OrderItem`. Schema-description-only fix: `prisma validate` ✓, `prisma migrate diff` shows **no** `order_items` diff (the only remaining drift is the pre-existing, unrelated `import_batches`/`medicines` diff from before this phase), `migrate status`: **18 migrations, up to date**.

**Migration file:** `backend/prisma/migrations/20260926000000_add_invoices/migration.sql` — additive, no columns dropped/renamed in existing tables.

## 3. Source-of-Truth (nothing new is invented)

- **Commercial facts:** historical `Order` + `OrderItem` rows only (prices already frozen at order time — never re-read from the catalog).
- **Seller / buyer / place-of-supply:** `OrderBillingSnapshot` only (frozen in Phase 5.5). Missing → `MISSING_BILLING_SNAPSHOT`.
- **HSN + GST/cess rates:** `MedicineTaxClassification` by `medicineId`. Missing → `MISSING_TAX_CLASSIFICATION`. Zero-rate classifications are respected (nothing is defaulted to 18%).
- **Math:** Phase 5.6 `calculateGstLine` / `calculateGstDocument` **only**. No duplicated formulas. A `GstValidationError` from the engine propagates as-is (no wrapping, deterministic behaviour).
- **Tax mode:** `BusinessProfile.pricingTaxMode` (`PENDING|INCLUSIVE|EXCLUSIVE`, default `PENDING`), frozen into `invoices.tax_mode`. `PENDING` → `InvoiceError: PENDING_TAX_MODE` (fail closed; no guessing).
- **Payment:** `Payment` linked iff one exists at creation time (`paymentId` null otherwise) — the invoice does not block on payments.

## 4. Tax Mode / Breakdown Semantics

- **EXCLUSIVE** (prices exclude GST): GST added on top — `grossAmount = Σ quantity×unitPrice`, tax on that, `totalAmount = gross + totalTax`. Intra-state → CGST/SGST split; inter-state (`buyerStateCode !== sellerStateCode`) → IGST.
- **INCLUSIVE** (prices include GST): engine de-taxes to arrive at taxable + tax such that `totalAmount = Σ quantity×unitPrice` (gross equals the paid amount).
- Display flags: intra-state case is shown as CGST+SGST columns; inter-state as IGST. (Determined by the engine from buyer/seller state codes.)

## 5. Numbering & Idempotency

- Format: `INV/{FY}/{seq:06d}` where `{FY}` = `YYYY-YY` (e.g. `INV/2026-27/000001`), Apr 1 → Mar 31 (`financialYearFor`).
- Atomic + transactional: inside the create transaction, upsert `InvoiceNumberCounter` for `{FY}` and increment — the returned row is the number source. **No MAX+1**, no random/timestamp numbers.
- Idempotency: early `findUnique(orderId)` short-circuits to the existing invoice; if two callers race, the second hits a `P2002` on the unique `orderId` and re-reads the winner. **Exactly one invoice and one number per order**, always the same number returned.
- Thread-safety: MySQL `AUTO_INCREMENT` provides the counter increment semantics via the unique primary-key/row-lock on `{FY}` (single-FY rows).

## 6. Immutability

Once created, the stored invoice **never changes**:
- Item columns are copies of order-line + classification values captured at creation; no back-reference recomputation.
- Confirmed by a live smoke test: after invoicing, the billing profile was renamed / buyer state moved to Gujarat (24) and a unit price was changed on the live order row — `GET /api/orders/:orderId/invoice` still returns the original invoice exactly (buyerStateCode 27, POS 27, gstRate 18, totalAmount 149.50).
- No update/delete endpoints exist. The ordering-of-payments case (`paymentId`) is fixed at creation; future payment linking is a Phase 5.8 item, and it will be a **one-time link** that never alters amounts.

## 7. API

`GET /api/orders/:orderId/invoice` (mapped in `invoices.controller.ts`, registered in `app.module.ts`):
| Who | Behaviour |
|---|---|
| Anonymous | 401 (guarded) |
| Order's owner customer | 200 + invoice, or 200 `{}` when none |
| Staff (ROLE_STAFF) | 200 + any invoice (invoice-less order → 200 `{}`), foreign/nonexistent order → 404 |
| Admin (ROLE_ADMIN) | same as staff |
| Any other customer | 404 (no leak — other-customer invoice never visible) |

Practicality: return of the **create** result is the raw Prisma object; HTTP serializes Prisma `Decimal` with stripped trailing zeros (`"149.5"`). All stored DB values are exactly 2-dp decimals (`149.50`); JSON string equality is not relied upon by clients (`fmtINR(Number(...))`).

## 8. Error Surface

`InvoiceError` codes: `ORDER_NOT_FOUND | MISSING_BILLING_SNAPSHOT | MISSING_SELLER_PROFILE | PENDING_TAX_MODE | MISSING_TAX_CLASSIFICATION`. Engine errors (`GstValidationError`) are passed through unmodified. `findByOrder` throws Nest `NotFoundException` for foreign/nonexistent orders so the controller returns 404 without leaking existence of the invoice.

## 9. Frontend

- `frontend/src/types/invoice.ts` — `Invoice`, `InvoiceItem`, `InvoiceTaxMode`, `InvoiceItemTaxability` (amounts 2-dp strings, nullable fields nullable).
- `frontend/src/services/invoice.service.ts` — `fetchOrderInvoice(orderId)` → `GET /orders/:orderId/invoice`; `orderInvoiceError(err)` (401/403/404/generic).
- `frontend/src/hooks/use-invoice.ts` — `useInvoice(orderId)` (`queryKey ["order", orderId, "invoice"]`).
- `frontend/src/components/orders/order-invoice.tsx` — `OrderInvoiceSection`: loading skeleton, error card, "Invoice not available" state, invoice display (number / FY / issue date / tax-mode badge / sold-by & billed-to / items with HSN, qty, rate, GST rate column, taxable & tax split, line total via `fmtINR`, document totals / POS / immutability note). No PDF, no download, no edit.
- Embedded in `frontend/src/components/orders/order-detail.tsx` (after `OrderBillingSnapshotSection`) and `frontend/src/app/(customer)/customer/orders/[id]/page.tsx` (after payment checkout).
- Frontend checks: `npx tsc --noEmit` ✓, `npm run lint` ✓, `npm run build` ✓.

## 10. Test Matrix & Results

- `invoice-numbering.spec.ts` (4): FY boundaries (Mar/Apr), zero-padded sequence 000001/000002, cross-FY reset.
- `invoices.controller.spec.ts` (5): 401 unauth, customer sees own invoice, staff/admin see any, 404 foreign/missing (delegates to service `findByOrder`).
- `invoice.service.spec.ts` (38): happy path (EXCLUSIVE intra-state, 2 items, exact money `118.00`/`31.50`, totals `130.00 gross / 19.50 tax / 149.50 total`, per-line `18.00`/`5.00` GST, HSN preserved, POS/buyer auto from snapshot), INCLUSIVE mode, IGST inter-state case, zero-rated medicine (rates 0.00, taxes 0.00), null-gstRate zero-tax item, numeric-string/number/Decimal input coercion, missing classification → `MISSING_TAX_CLASSIFICATION`, missing snapshot → `MISSING_BILLING_SNAPSHOT`, PENDING mode → `PENDING_TAX_MODE`, order-not-found → `ORDER_NOT_FOUND`, idempotency (same number, one row; second create returns existing without re-increment), numbering uniqueness across two orders, snapshot text copied verbatim, immutability simulation (inputs changed after create → stored invoice values unchanged), paymentId null without payment, engine error passthrough, explicit-zero vs null corruption guards.

**47 new tests** (invoice specs). Backend full suite: **596 passed / 33 suites** ✓ (`npx jest`). `npm run build` ✓.

## 11. Live Smoke Test (dev DB, script-only — no staged files)

Ran against the compiled backend (`dist`), `setGlobalPrefix("api")` + global `ValidationPipe` + JWT auth, supertest on the Nest HTTP server, and `InvoiceService` directly for the internal create path:
- seller patched transiently to EXCLUSIVE/27 + restored to its real `PENDING`/null values in cleanup (live `pricingTaxMode` is `PENDING` — deliberately unchanged);
- GET matrix green: 401 anon, 200 `{}` (owner without invoice and staff on invoice-less order), 404/404 (foreign/other customer + nonexistent for staff);
- `createInvoiceForOrder` → `INV/2026-27/000001`, EXCLUSIVE, exact totals (130.00 gross / 9.75+9.75 / 19.50 tax / 149.50 total; 18%/5% + HSN 3004/3005; lines 118.00/31.50);
- idempotent second create → same number, 1 row; owner/staff/admin GET 200; other real customer 404; immutability-against-live-changes 200 unchanged;
- controlled-error paths (MISSING_BILLING_SNAPSHOT, ORDER_NOT_FOUND) reproduced live;
- cleanup log-only-guarded; `SMOKE_OK`, final counts all 0 (invoices, invoice_items, invoice_number_counters, orders, order_items, shop_medicines, classifications, profiles, snapshots).

## 12. Invariants (verified)

1. Exactly one invoice per order; one number per FY counter; number never reused.
2. Amounts are DECIMAL(12,2)/DECIMAL(5,2) and stored as exactly-2-dp strings; no float anywhere.
3. `gross + totalTax = totalAmount` for EXCLUSIVE; `gross = Σ line totals` and `taxable + totalTax = totalAmount` for INCLUSIVE.
4. CGST+SGST+IGST+cess breakdown sums to `totalTax`; CGST=SGST for intra-state, IGST alone for inter-state.
5. Item tax split sum equals the item's tax; `lineTotal + tax = lineTotalAfterTax`.
6. Stored invoice is immutable (data copied at creation; no live recompute).
7. Fail-closed on missing/pending client data; engine math is the only math.
8. No public create/update/delete endpoint — invoice rows can only come from `InvoiceService.createInvoiceForOrder`.

## 13. Confirmation: Migration & DB state

- One additive migration: `20260926000000_add_invoices` (3 tables + enum). `prisma validate` ✓; `prisma migrate status`: 18/18 up to date; `migrate diff` clean for sales data (only the pre-existing `import_batches`/`medicines` drift remains — untouched).
- Schema fix `OrderItem @map("unit_price")/@map("line_total")` — description-only, no migration.
- Post-phase DB counts (dev): manufacturers 7,648 · medicines 253,973 · users 11 · import_batches 1 · business_profiles 1; invoices 0 · invoice_items 0 · invoice_number_counters 0 · orders 0 · order_items 0 · payments 0 · customer_billing_profiles 0 · medicine_tax_classifications 0 · order_billing_snapshots 0.

## 14. Confirmation: NO Client Tax Policy Activated

This phase freezes the **current** live `business_profile.pricing_tax_mode = 'PENDING'` into any invoice it creates — there are **zero** invoices in the DB and creation fails (`PENDING_TAX_MODE`) until the client/CA supplies an explicit `pricingTaxMode`, the real seller GSTIN/state, and per-medicine HSN+GST rates. Nothing was invented; the smoke script patched EXCLUSIVE/27 only transiently and restored the real PENDING/null values.

## 15. NOT a Legal / Tax Compliance Certification

Invoice numbers use the platform-internal `INV/{FY}/{seq}` series, the tin tax fields snapshot whatever the plate holds, and no e-invoicing/IRN/QR/hardcopy is produced. This is an internal representation intended to crystallize tax figures for later CA confirmation — **not** a legally valid tax invoice and **not** a certification of GST compliance.

## 16. Known Limitations

- No PDF, download, IRN, QR, or e-invoice JSON generation.
- No automatic invoicing on payment/order completion (intentional — explicit internal trigger only).
- `paymentId` is fixed at creation and not yet auto-linked on later payment events (Phase 5.8).
- Seller GSTIN/state and per-medicine HSN/rates are client-pending; invoice creation is fail-closed until they exist.
- Public `GET` serializes Prisma `Decimal` with stripped trailing zeros (equality/presentation only — stored values retain exact 2-dp precision).
- No pagination/listing of invoices beyond order-scoped retrieval.

## 17. Recommended Next Phase

- **Phase 5.8:** payment/invoice linkage one-time set, invoice listing for staff/admin, optional download/print (browser-side render) — and, once the client supplies `pricingTaxMode` + GSTIN/state + HSN/rates, activate the internal trigger policy and data-verify against real orders.

## Regression, Build, and Audit Results

- Backend full suite: **596 passed / 33 suites**; backend `npm run build` ✓; `npx prisma validate` ✓; `migrate status` 18/up-to-date.
- Frontend: `npx tsc --noEmit` ✓, `npm run lint` ✓, `npm run build` ✓.
- Live smoke: `SMOKE_OK`; all controlled tables restored to 0; real business profile untouched.

## Files Created / Modified

**Backend — new:**
- `backend/src/invoices/invoice.service.ts`, `invoices.controller.ts`, `invoices.module.ts`, `invoice-numbering.ts`, `invoice.service.spec.ts`, `invoices.controller.spec.ts`, `invoice-numbering.spec.ts`, `index.ts`, `invoice.errors.ts` (as used)
- `backend/prisma/migrations/20260926000000_add_invoices/migration.sql`

**Backend — modified:**
- `backend/prisma/schema.prisma` (Invoice models + `OrderItem @map("unit_price")/@map("line_total")` fix)
- `backend/src/app.module.ts` (register `InvoicesModule`)

**Frontend — new:**
- `frontend/src/types/invoice.ts`, `frontend/src/services/invoice.service.ts`, `frontend/src/hooks/use-invoice.ts`, `frontend/src/components/orders/order-invoice.tsx`

**Frontend — modified:**
- `frontend/src/components/orders/order-detail.tsx`, `frontend/src/app/(customer)/customer/orders/[id]/page.tsx`

**Docs:** `docs/phase-5.7-deliverables.md` (this file).

No commit made; nothing staged. Backup of the pre-5.7 DB remains untracked.

## Unresolved Client Dependencies (unchanged, still pending)

- GST registration status / GSTIN (seller) — live value `PENDING`/null.
- Per-medicine HSN + GST rates (and cess policy if any).
- GST-inclusive vs GST-exclusive pricing (`pricingTaxMode`) — live value `PENDING`.
- B2C vs B2B handling.
- CA confirmation regarding GST/e-invoicing.

**Stopping after Phase 5.7 — Phase 5.8 is not started.**