# Phase 5.9 — Credit Note Foundation — Deliverables

**Date:** 2026-09-23
**Status:** Complete — implemented, unit-tested, build/schema verified, and live smoke-tested against the dev database. One additive migration (20 migrations, DB up to date). New, guarded read+create surface: `GET` / `POST /api/orders/:orderId/credit-note`. No refund/invoice behavior changed. The credit note is an **immutable downstream financial document** that reverses a refunded order's already-issued invoice — amounts, tax, rates, and seller/buyer/POS identity are copied **verbatim** from the frozen invoice and refunded payment; nothing is recomputed and nothing is ever client-supplied.

## 1. Scope

Adds the **Credit Note Foundation** — the frozen, self-contained reversal document that Phase 5.7's invoice + Phase 5.8's refund reconciliation produced the facts for:

- **Creation**: exactly one immutable credit note per **fully refunded** Razorpay payment (`Payment.paymentId` is UNIQUE), reversing the order's issued invoice line-for-line.
- **Read**: `GET /api/orders/:orderId/credit-note` — CUSTOMER (own order only), STAFF/ADMIN (any); returns the stored credit note (header + reversed line items) or empty when none exists. Read-only.
- **Guarded create surface**: `POST /api/orders/:orderId/credit-note` (STAFF/ADMIN, empty body, idempotent, `@HttpCode(200)`). The refund endpoint does **not** auto-trigger credit notes — creation is always an explicit internal/guarded call.
- **Reconciliation fails closed**: a credit note is **never** created unless the refunded payment + issued invoice reconcile EXACTLY (see §6). Seller `pricingTaxMode` PENDING → 503 (production is currently PENDING, so live creation is blocked until the client decides).
- **No GST formula re-run**: totals and per-line tax are the invoice's stored values, reversed verbatim. No live `MedicineTaxClassification`, `BusinessProfile` identity, or `CustomerBillingProfile` is ever read at credit-note time.

Out of scope: PDF/formatting, GST return/filing integration, refund listing/reports, credit-note edit/void flows, auto-trigger from refunds, frontend UI.

## 2. Data Model (additive migration)

**Migration:** `backend/prisma/migrations/20260928000000_add_credit_notes/migration.sql` — additive only (3 new tables, no drops/renames, no edits to existing migrations). Applied via `npx prisma migrate deploy`; `migrate status`: 20/20 up to date; `prisma validate` ✓; `prisma generate` ✓.

| Table | Purpose | Key rules |
|---|---|---|
| `credit_notes` | The immutable credit-note header | `payment_id` **UNIQUE** (one refund → one credit note); `credit_note_number` UNIQUE; `financial_year`; FKs `order_id`/`payment_id`/`invoice_id` all **ON DELETE RESTRICT** (`invoice_id` RESTRICT — the upstream invoice can never be deleted while a credit note references it); seller/buyer/POS snapshot columns are **copies of the invoice's frozen values**; amounts stored as 2-dp strings |
| `credit_note_items` | Reversed line items | Verbatim copy of `invoice_items` (incl. `gst_rate`, `cess_rate`, per-line `cgst/sgst/igst/cess`, `line_total`); historical plain refs `invoice_item_id`/`medicine_id` (no FK) so future medicine/classification changes can never distort the reversal; **ON DELETE CASCADE** on the credit note |
| `credit_note_number_counters` | SEPARATE credit-note numbering series | Only `financial_year` (PK) + `last_sequence`; **not** the invoice counter — the CN series is independent of the INV series |

Every money column is `DECIMAL(12,2)`; every amount is persisted via `.toFixed(2)`.

## 3. Numbering

- Format: `CN/{financialYear}/{sequence:06d}` — e.g. `CN/2026-27/000001`.
- Financial year follows the same April 1 – March 31 rule as invoices (`financialYearFor`, shared from `invoices/invoice-numbering`).
- Sequence comes from the DB-backed `credit_note_number_counters` row via an **atomic upsert increment** — never `MAX+1`, never random, never timestamped, never client-supplied. A rolled-back transaction rolls its allocation back; the UNIQUE `credit_note_number` is the final safety net.
- First number per FY starts at 000001 regardless of how many invoices exist (independent series).

## 4. Reversal Rules (verbatim, no re-computation)

The credit note header copies from the **stored Invoice** (which itself copied from the frozen snapshot):

- `taxMode`, `currency`, `grossAmount`, `taxableAmount`, `cgstAmount`, `sgstAmount`, `igstAmount`, `cessAmount`, `totalTax`, `totalAmount` — exactly the invoice's stored values (2-dp strings).
- `sellerLegalName/TradeName/Gstin/Pan/Address*/City/State/StateCode/Pincode`, `buyer*`, `placeOfSupplyState/Code` — copied from the invoice's frozen values (never re-read from live profiles).
- `originalInvoiceNumber` + `originalInvoiceDate` — the exact invoice being reversed.
- `reason` is the fixed constant `"Full refund of the invoice amount"` — never client-supplied.
- Each `credit_note_item` copies the matching `invoice_item` verbatim (`invoiceItemId` preserved as the historical FK-less reference).

**Immutability:** there is NO update/delete/void method, and no PUT/PATCH/DELETE route. Live changes to buyer profile, classification, or seller config after creation do not touch a stored credit note (verified live, see §11).

## 5. Creation Contract (`CreditNotesService.createCreditNoteForRefund(paymentId)`)

Internal, transactional. Reads ONLY authoritative historical rows. Fail-closed sequence (each failure = coded `CreditNoteError`):

1. **Idempotency** — payment already has a credit note → return it unchanged.
2. **Lock** — `SELECT id FROM payments WHERE id = $1 FOR UPDATE` (concurrent attempts serialize on ONE creation).
3. **Eligibility** — status must be `REFUNDED` (`PAYMENT_NOT_REFUNDED`); provider must be `RAZORPAY` (`UNSUPPORTED_PROVIDER` — MANUAL has no valid invoice/refund relationship); full Phase 5.8 metadata present (`REFUND_METADATA_INCOMPLETE`); `refundCurrency == currency` (`CURRENCY_MISMATCH`); `refundAmount == amount` exactly (`REFUND_AMOUNT_MISMATCH`).
4. **Sources** — order + its invoice (with frozen lines); `ORDER_NOT_FOUND` / `INVOICE_NOT_FOUND` / zero-line `INVALID_INVOICE`.
5. **Config** — `BusinessProfile` id 1 must exist (`MISSING_SELLER_PROFILE`) and `pricingTaxMode` must not be `PENDING` (`PENDING_TAX_MODE`, mirrors Phase 5.7). **The live profile IS PENDING → live production credit-note creation returns 503 — fail-closed by design.**
6. **Reconciliation** — `invoice.currency == payment.currency` (`CURRENCY_MISMATCH`) and `Invoice.totalAmount == Payment.amount` EXACTLY (`INVOICE_REFUND_MISMATCH`). Note: GST-**inclusive** invoices reconcile exactly (`130.00 == 130.00`); a GST-**exclusive** invoice total (e.g. `149.50`) can never equal the collected payment (`130.00`) and therefore **fails closed** — this is the documented, tested behavior.
7. **Allocate + create** — atomic number from the CN counter, then one `creditNote.create` with nested items. A concurrent duplicate loses on the UNIQUE `payment_id` (P2002) → re-reads and returns the winner unchanged.

## 6. API Surface & Authorization

| Route | Roles | Semantics |
|---|---|---|
| `GET /api/orders/:orderId/credit-note` | CUSTOMER (own), STAFF, ADMIN | Read-only. Customer sees only their own order (foreign / nonexistent → same 404, no existence leak). Existing order with no credit note → `200` empty. Returns the stored credit note + items; never recalculated. |
| `POST /api/orders/:orderId/credit-note` | STAFF, ADMIN only | Empty body (`CreateCreditNoteDto` forbids every field → 400). Idempotent `200` (existing credit note returned unchanged). Serves `createForOrder(orderId)` → resolves the order's single payment → `createCreditNoteForRefund`. |

Controller error mapping: 404 (no payment/invoice/order) · 400 (`UNSUPPORTED_PROVIDER`, or body fields) · 409 (`PAYMENT_NOT_REFUNDED`, `REFUND_METADATA_INCOMPLETE`, `INVALID_INVOICE`, `CURRENCY_MISMATCH`, `REFUND_AMOUNT_MISMATCH`, `INVOICE_REFUND_MISMATCH`) · 503 (`MISSING_SELLER_PROFILE`, `PENDING_TAX_MODE`). Non-domain errors propagate. `PATCH`/`DELETE` → 404 (no route).

## 7. Error Surface (`CreditNoteError` codes)

`PAYMENT_NOT_FOUND` · `PAYMENT_NOT_REFUNDED` · `UNSUPPORTED_PROVIDER` · `REFUND_METADATA_INCOMPLETE` · `ORDER_NOT_FOUND` · `INVOICE_NOT_FOUND` · `INVALID_INVOICE` · `MISSING_SELLER_PROFILE` · `PENDING_TAX_MODE` · `CURRENCY_MISMATCH` · `REFUND_AMOUNT_MISMATCH` · `INVOICE_REFUND_MISMATCH`.

A failing attempt writes nothing (single transaction; failed creations leave no credit note, no counter increment that survives).

## 8. Frontend

**None.** No frontend files were created or modified. Credit-note UI is a later phase (`Phase 5.11`).

## 9. Test Matrix & Results

**Backend full suite: 670 passed / 36 suites** (`npx jest`, was 612/33 pre-phase; **+58 tests** in 3 new suites).

- `credit-note-numbering.spec.ts` — `financialYearFor` re-used; `formatCreditNoteNumber`/`parse` round-trip; `CN/2026-27/000001` shape; boundary sequence formats.
- `credit-notes.service.spec.ts` (in-memory prisma access-tracking harness) — happy path total == payment amount; **verbatim** tax reversal (doc + per-line: cgst/sgst/igst/cess/taxable/totalTax/lineTotal/rates); header refs (original invoice/order/payment + dates); number allocation + sequence advance; sequential **idempotency**; **concurrent** P2002 → winner; all 12 controlled error codes; failed creation writes nothing; single transaction; no update/delete/void methods; transaction touches exactly the 6 expected tables and never invoices/snapshots/classifications/live profiles; frozen-after-live-change; read contract (own/foreign/nonexistent/null, read never creates).
- `credit-notes.controller.spec.ts` — guard/Role metadata, route path, `@HttpCode(200)`; DTO empty-contract through an app-scoped `ValidationPipe({ whitelist, transform, forbidNonWhitelisted })` (any body field → 400); full error-code→status mapping; read vs create role separation.

All existing invoice / refund / billing / order / auth tests pass unchanged.

## 10. Live Smoke Test (dev DB, temp fixtures only — not staged)

Booted the real compiled backend (`dist`), global prefix `api` + `ValidationPipe` + real JWT auth on the real Nest HTTP server. The live seller profile (`pricingTaxMode` PENDING, state/stateCode null) was **transiently** decided to INCLUSIVE / Maharashtra/27 so a reconcilable invoice could exist (GSTIN/legal identity never patched), then fully restored at cleanup. Temp medicines/classifications/shop-prices/customer-billing-profile/orders/payments/invoices created and deleted; every smoke row and both counter series removed; DB restored to the exact pre-phase baseline.

- `A` authz/read before creation: 401 anon · 200 empty for owner & staff · forged customer 401 (no leak) · 404 nonexistent order ✓
- `B` create guards: customer POST 403 · staff POST with `amount` 400 ✓
- `C` PENDING config fails closed: POST → **503**; internal service → `PENDING_TAX_MODE` ✓ (this is the live production state)
- `D` happy create: 200 `CN/2026-27/000001`, total `130.00`, verbatim `INCLUSIVE` reversal (`113.32 taxable + 8.35 CGST + 8.33 SGST + 0 IGST + 0 cess` matches the invoice's own rounding split), `originalInvoiceNumber` reference, 2 reversed line items pointing at the original `invoice_item_id`s, seller/buyer/POS from the frozen invoice ✓
- `E` idempotency + concurrency: repeat POST (admin) → same number; `Promise.all` staff+admin → 200/200 and exactly **one** row `CN/2026-27/000001` ✓
- `F` owner/staff/admin GET after creation → 200, same frozen values ✓
- `G` controlled failures (all report, nothing written): refund metadata gap 409 · refunded-without-invoice 404 · SUCCEEDED (not refunded) 409 · MANUAL 400 · invoice-total-vs-refund mismatch (`130.00` vs `140.00`) 409 `INVOICE_REFUND_MISMATCH` ✓
- `H` immutability: after live buyer-profile / classification / seller-mode changes, GET still returns `buyerStateCode 27`, line rate `18`, total `130.00` ✓; `PATCH`/`DELETE` → 404 (no mutation surface) ✓
- `SMOKE_OK`; final counts all 0 including the three new credit-note tables; seller profile restored to `PENDING`/null/null.

## 11. Invariants (verified)

1. One payment → at most one credit note (`payment_id` UNIQUE); one number → one credit note (`credit_note_number` UNIQUE).
2. Amounts/tax/rates/reason are never client-supplied; bodies must be empty.
3. Reversal is verbatim from the frozen invoice — the GST formula is never re-run; no live classification/profile reads.
4. Reconciliation fails closed: `REFUNDED` + RAZORPAY + full metadata + `refundAmount == amount` + `invoice.total == payment.amount` + matching currencies, or no credit note.
5. GST-EXCLUSIVE invoices cannot reconcile with a full refund and correctly reject — documented.
6. Idempotent sequential + concurrent (row lock + P2002 re-read).
7. Immutable: no update/delete/void path exists; upstream rows are protected by RESTRICT FKs.
8. `PENDING` seller config → 503 now and until decided (mirrors Phase 5.7).
9. Read is role-scoped; customer ownership enforced; no existence leak for foreign/nonexistent orders.
10. Refund endpoint does not auto-trigger credit notes.

## 12. Migration & DB State Confirmation

- One additive migration `20260928000000_add_credit_notes`; `prisma validate` ✓; `migrate status`: 20/20 up to date; `prisma generate` ✓; live `information_schema` probe confirmed `credit_notes`, `credit_note_items`, `credit_note_number_counters` with expected columns/types and expected FK/unique constraints.
- Post-phase DB counts (dev): manufacturers 7,648 · medicines 253,973 · users 11 · import_batches 1 · business_profiles 1; and **0** rows in: orders · order_items · payments · inventory_batches · stock_movements · shop_medicines · carts · cart_items · suppliers · app_meta · customer_billing_profiles · medicine_tax_classifications · order_billing_snapshots · invoices · invoice_items · invoice_number_counters · **credit_notes · credit_note_items · credit_note_number_counters**.
- Live `business_profiles` remains `PENDING`/null/null (untouched).

## 13. Backup

`backend/backup-pre-credit-note-2026-09-22T18-50-58-604Z.sql` (53,357,202 bytes) taken via `pg_dump` **before** any schema mutation this phase. Untracked, not staged, not committed.

## 14. NOT a Tax / Legal Compliance Certification

The credit note is an engineering-owned frozen reversal document. It does not constitute filing, GST-return treatment of refunds, ledgering, or a CA confirmation of the reversal policy. Regulated treatment of credit notes under GST is out of scope until the client confirms registration, rates, HSN, and inclusive/exclusive pricing.

## 15. Known Limitations

- Credit notes exist only for **fully refunded** Razorpay payments with complete Phase 5.8 metadata; MANUAL refunds/partial refunds/legacy REFUNDED-without-metadata rows cannot produce one.
- GST-EXCLUSIVE-enrolled sellers cannot produce a reconciling credit note until pricing policy is decided (fail-closed by design).
- No PDF/print, no credit-note listing/reporting, no edit/void/correction flow (deliberately none — immutability).
- Amounts mirror the invoice's rounding split (per-line CGST/SGST halves may differ by ₹0.01); the credit note preserves that line-level split verbatim from the invoice.
- No frontend surface yet.

## 16. Recommended Next Phase

- **Phase 5.10:** GST PDF / print formatting for invoices and credit notes (browser/PDF shape only; **not started**).
- **Phase 5.11:** customer/staff UI for invoices and credit notes, plus reconciliation/refund listing (**not started**).
- Dependency remains: client decides `pricingTaxMode`, GSTIN/state, per-medicine HSN+rates — until then production credit-note creation correctly returns 503.

## Regression, Build, and Audit Results

- Backend full suite: **670 passed / 36 suites** ✓
- Backend `npm run build` (nest build) ✓ · `npx prisma validate` ✓ · `migrate status` 20/up-to-date · `prisma generate` ✓
- Live smoke: `SMOKE_OK`; all controlled tables (incl. 3 new) restored to 0; seller profile restored; backup intact.
- Frontend: no changes; nothing staged or committed.

## Files Created / Modified

**Backend — new:**
- `backend/prisma/migrations/20260928000000_add_credit_notes/migration.sql`
- `backend/src/credit-notes/credit-notes.service.ts`
- `backend/src/credit-notes/credit-notes.controller.ts`
- `backend/src/credit-notes/credit-notes.module.ts`
- `backend/src/credit-notes/credit-note-numbering.ts`
- `backend/src/credit-notes/dto/create-credit-note.dto.ts`
- `backend/src/credit-notes/credit-notes.service.spec.ts`
- `backend/src/credit-notes/credit-notes.controller.spec.ts`
- `backend/src/credit-notes/credit-note-numbering.spec.ts`

**Backend — modified:**
- `backend/prisma/schema.prisma` (Order.Payment.Invoice + credit-note relations; 3 new models)
- `backend/src/app.module.ts` (registered `CreditNotesModule`)

**Docs:** `docs/phase-5.9-deliverables.md` (this file).

**Intentionally unchanged:** refund endpoint/DTO, invoice module, snapshot module, payments gateway, order cancellation, checkout, frontend.

No commit made; nothing staged. Backup of the pre-5.9 DB remains untracked.

## Unresolved Client Dependencies (unchanged, still pending)

- GST registration status / GSTIN (seller) — live value `PENDING`/null.
- Per-medicine HSN + GST rates (and cess policy if any).
- GST-inclusive vs GST-exclusive pricing (`pricingTaxMode`) — live value `PENDING`.
- B2C vs B2B handling.
- CA confirmation regarding GST/e-invoicing/credit-note/refund treatment.

**Stopping after Phase 5.9 — Phase 5.10 is not started and Phase 5.11 is not started.**