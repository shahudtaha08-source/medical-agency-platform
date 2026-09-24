# Phase 5.11 — Final Financial Operations + QA Readiness — Completion Report

**Date:** 2026-09-23
**Status:** Complete — kitted, verified, and live smoke-tested end-to-end on the dev database, then fully cleaned back to the exact pre-phase baseline. **No migration was required** (20/20, schema unchanged). This is the final phase of the 5.x commercial financing stream: the financial registers (invoices, credit notes, payments), staff/admin register frontends, billing-snapshot staff access, the checkout billing-profile nudge, PDF downloads ready for customers, and the complete QA-readiness gate matrix all PASS.

---

## 1. Scope (what Phase 5.11 delivered)

1. **Financial registers** — read-only, role-guarded list surfaces:
   - `GET /api/invoices` — STAFF/ADMIN. Server-side pagination (`page`/`pageSize`, max 100) + safe filters (`invoiceNumber`, `orderId`, `customerEmail`, `fromDate`, `toDate`). Envelope `{ data, meta: { total, page, pageSize, totalPages } }`. Row = frozen summary (number, FY, date, taxMode, currency, seller/buyer identity, taxable/totalTax/totalAmount); **no line items**, **no secrets**.
   - `GET /api/credit-notes` — STAFF/ADMIN. Same envelope/filtering (`creditNoteNumber`, `invoiceNumber`, `orderId`, ...). Row = frozen reversal summary incl. `originalInvoiceNumber`, reason, reversed totals. **No line items.**
   - `GET /api/payments` — STAFF/ADMIN. Same envelope/filtering (`paymentId`, `orderId`, `status`, `provider`, ...). Row rendered by `formatPayment` WITHOUT the checkout envelope (a register cannot drive checkout) and WITHOUT key/signature material. Refund metadata (`providerRefundId`, `refundedAt`, `refundAmount`, `refundCurrency`) surfaced when present.
   - Role matrix enforced: anonymous 401, CUSTOMER 403, STAFF and ADMIN 200. Invalid pagination (`page=0`) → 400.
2. **Billing snapshot staff access** — `GET /api/orders/:orderId/billing-snapshot` (STAFF/ADMIN) so staff/admin can verify the frozen seller/buyer/POS facts an invoice was built from.
3. **Checkout billing nudge** — customers without a billing profile see `BillingProfileNudge` at checkout (Phase 5.3 foundation surfaced).
4. **Customer invoice / credit-note + PDF downloads** surfaced in the order detail page, with backend `invoice/pdf` and `credit-note/pdf` routes serving real `application/pdf` documents.
5. **Staff/Admin register frontends** — `/staff/invoices`, `/staff/credit-notes`, `/staff/payments`, `/admin/invoices`, `/admin/credit-notes`, `/admin/payments` (+ settings pages) rendered in the existing staff/admin shell nav.
6. **Complete QA-readiness gates** (see §5) + **end-to-end live smoke test** (see §7) + **baseline restoration** (see §8).

## 2. Data Model

**No schema change this phase.** Schema remains at 20 migrations / 20 applied; `npx prisma validate` ✓; `npx prisma migrate status` → "Database schema is up to date"; `prisma generate` ✓. All register reads operate on the existing frozen tables (`invoices`, `credit_notes`, `payments`, `order_billing_snapshots`).

One intentionally observed behavior: `payments.payment_id` on an invoice is a **historical reference** — it is `null` when no payment row existed at invoice-creation time, and populated when one did (the smoke flow seeded the payment before invoice creation, so the register correctly displayed `paymentId`). Deleting a payment never cascades to the invoice (`SET NULL`).

## 3. Register Contracts (read-only by design)

- All three registers share: `POST`-only mutation surface absent (only `GET`); `PATCH`/`DELETE` → 404; `data`+`meta` envelope; `customerEmail` filters case-insensitive; no-match filters return `[]` with correct `meta`, not errors.
- Invoice/credit-note rows expose **frozen document summaries** — never recomputed, never line-level, never a path back into gateway/checkout state.
- Payment rows explicitly exclude the checkout envelope (cannot re-drive a payment from a register) and never include Razorpay `key_id`/signatures.
- Register creators added in this phase build on the long-standing internal services (`InvoiceService.findAllRegister`, `CreditNotesService.findAllRegister`, `PaymentsService.findAllRegister` + `formatPayment`).

## 4. Frontend

- Register components + hooks: `use-invoice-register.ts`, `use-credit-note-register.ts`, `use-payment-register.ts` with matching `frontend/src/components/registers/*` tables (server-side pagination + filters integrated).
- Pages wired into staff & admin shells: `/staff/invoices`, `/staff/credit-notes`, `/staff/payments`, `/admin/invoices`, `/admin/credit-notes`, `/admin/payments` (+ `/staff/settings/business-profile`, `/admin/settings/business-profile`).
- Order detail page now shows the order's invoice and credit note (when they exist) with **PDF download** buttons via `use-pdf-download.ts` / `pdf-download.service.ts`.
- Checkout shows `BillingProfileNudge` for customers missing a billing profile.
- Customer/owner access model preserved: order detail renders `invoice`/`credit-note` blocks only for the owning customer; foreign customers get the same 404 as a normal non-existent order.

## 5. QA-Readiness Gate Matrix (all PASS)

| Gate | Command | Result |
|---|---|---|
| Backend unit/integration suite | `npx jest` (backend) | **45 suites / 737 tests passed** (up from 39/685 pre-5.11; +6 new register spec suites) |
| Backend build | `npm run build` (nest build) | ✓ compiled |
| Prisma schema | `npx prisma validate` | ✓ schema valid |
| Migrations | `npx prisma migrate status` | ✓ 20/20 up to date (no new migration this phase) |
| Frontend typecheck | `npx tsc --noEmit` (frontend) | ✓ no errors |
| Frontend lint | `npm run lint -- --max-warnings 0` | ✓ no warnings/errors |
| Frontend build | `npm run build` (frontend) | ✓ compiled; all register/settings routes emitted (`/staff/invoices`, `/staff/credit-notes`, `/staff/payments`, `/admin/invoices`, `/admin/credit-notes`, `/admin/payments`, `/staff|admin/settings/business-profile`) |

New spec files (all passing), focused on the register layer:
- `backend/src/invoices/invoices-register.controller.spec.ts`, `backend/src/invoices/invoice-register.service.spec.ts`
- `backend/src/credit-notes/credit-notes-register.controller.spec.ts`, `backend/src/credit-notes/credit-note-register.service.spec.ts`
- `backend/src/payments/payments-register.controller.spec.ts`, `backend/src/payments/payment-register.service.spec.ts`

## 6. Live Smoke Test — Setup

Booted the **real compiled backend** against the dev DB on `:4000` (global prefix `api`, real JWT auth). Fixtures were created programmatically, executed through the real HTTP + real internal services, then deleted and the DB restored. All artifacts live OUTSIDE the repo (`%TEMP%\opencode\p511\`); nothing smoke-related is staged.

- Smoke users: `smokestaff` (STAFF), `smokeadmin` (ADMIN), `smokecustomer.a` (Karnataka/29 — Bengaluru), `smokecustomer.b` (Maharashtra/27).
- Seller profile temporarily decided to `EXCLUSIVE` / REGISTERED / Maharashtra-27 / "Smoke Test Pharma Pvt Ltd" (`GSTIN 27SMOKE1234F1Z5`) **with the original pre-state saved first** for exact restoration. The live profile's real state is a `PENDING`/null shell.
- One master medicine + tax classification (HSN 3004, 18% taxable), one shop medicine (`₹125.00`), one inventory batch (`SMOKE-BATCH-5-11`, qty 100), billing profiles for both customers.
- Order: 2 × `₹125.00` = `₹250.00` subtotal; seller 27 → buyer 29 = **inter-state → IGST 18% = ₹45.00; invoice total ₹295.00 EXCLUSIVE**.

### 6.1 Order/snapshot flow (real HTTP)
`login` ×4 ✓ → `POST /api/cart/items` ✓ → `POST /api/orders` → order placed ✓ → order detail with 1 item, qty 2, unit price frozen `125.00` ✓ → **exactly one billing snapshot**, seller/buyer/POS frozen (seller 27, buyer 29, place-of-supply 29) ✓ → `GET /orders/:id/invoice` before internal creation = 200 empty (no auto-invoice; creation stays internal by design) ✓ → customer 403 on snapshot endpoint ✓ → foreign-customer order detail / invoice / invoice-pdf all 404 (no leak) ✓.

### 6.2 Financials (real compiled internal services)
1. Payment seeded **SUCCEEDED** (Razorpay, `pay_smoke_test`/`order_smoke_test`, `₹295.00`) — the realistic pay→invoice→refund ordering.
2. `InvoiceService.createInvoiceForOrder` → **`INV/2026-27/000001`, ₹295.00, EXCLUSIVE, INR**; `paymentId` correctly recorded.
3. Payment transitioned to **REFUNDED** with full Phase 5.8 metadata (`rfnd_smoke_test`, `refundedAt`, refund ₹295.00 INR).
4. `CreditNotesService.createCreditNoteForRefund` → **`CN/2026-27/000001`, ₹295.00 — verbatim frozen reversal** (250.00 taxable + 45.00 IGST), referencing the original invoice.
5. Seller profile mutated afterwards (name, GSTIN, state → RENAMED/Gujarat-24) to prove immutability.

### 6.3 Register + PDF smoke (72/72 assertions PASS)
- **Invoice register**: 1 row; number, orderId, paymentId, buyer email/name, seller legal name all correct; `taxable 250.00 / totalTax 45.00 / total 295.00 / INR / EXCLUSIVE`; no line items; no signature/secret; pagination meta `{total:1,totalPages:1}`; admin same; filters `invoiceNumber`, `orderId`, `customerEmail` (case-insensitive), date range all work; no-match → `[]`; `pageSize=1&page=2` → 0 rows with correct meta; `page=0` → **400**.
- **Credit-note register**: 1 row; `originalInvoiceNumber`, orderId, paymentId, reason present; frozen totals verbatim; filters work; admin same.
- **Payment register**: 1 row; `paymentId`, orderId, `amount 295.00 INR`, `status REFUNDED`, provider + provider ids, `providerRefundId rfnd_smoke_test`, `refundedAt`, `refundAmount 295.00 INR`; **NO checkout envelope** (cannot drive checkout); **no key/signature secrets**; `status`/`provider`/`paymentId`/`orderId` filters work; wrong status → `[]`; admin same.
- **Order-scoped docs**: owning customer GETs own invoice + credit note (1 item line) ✓; staff invoice PDF → 200, `Content-Type: application/pdf`, non-zero body starting `%PDF`, `Content-Disposition` filename `*.pdf` ✓; credit-note PDF identical ✓; customer can download both PDFs ✓ (files captured as evidence: `smoke-invoice-INV-2026-27-000001.pdf` 3,305 B and `smoke-credit-note-CN-2026-27-000001.pdf` 3,364 B, both valid `%PDF`).
- **Immutability** (after profile rename): snapshot and invoice still report the ORIGINAL seller name / GSTIN / state-27 ✓ — registers read frozen rows, never live config.

## 7. Cleanup & Baseline Restoration (exact)

Cleanup deleted **only** the smoke rows (by id/email from the harness state file) in FK-safe order: credit-note items + credit note → invoice (items cascade) → payment → snapshot → order items + order → batch stock movements + inventory batch → cart/cart items → shop medicine → tax classification → billing profiles + users. `BusinessProfile` restored to its saved pre-state. Both FY `2026-27` counter rows removed (they did not pre-exist).

Final counts (via Prisma):

```
medicines 253,973 · manufacturers 7,648 · users 11 · import_batches 1 · business_profiles 1
orders 0 · order_items 0 · payments 0 · order_billing_snapshots 0
invoices 0 · invoice_items 0 · invoice_number_counters 0
credit_notes 0 · credit_note_items 0 · credit_note_number_counters 0
medicine_tax_classifications 0 · shop_medicines 0 · customer_billing_profiles 0
carts 0 · cart_items 0 · inventory_batches 0 · stock_movements 0
BASELINE RESTORED ✓
```

The smoke server process was terminated (port 4000 verified free).

## 8. Important Nuances Verified

- Invoice numbering remains atomic per-FY via `invoice_number_counters`; credit notes use the independent `credit_note_number_counters` series. Smoke rolled both back fully.
- The **live seller profile remains an empty `PENDING`/null shell** — exactly as it existed before this phase. Consequence (unchanged since 5.7/5.9): a newly-added live order **cannot yet produce an invoice or credit note** until the client decides GSTIN/state, HSN/rates per medicine, and `pricingTaxMode`; creation fails closed. The register UI surfaces rows fine once documents exist.
- Invoice `paymentId` is a historical reference captured at invoice time (present in smoke because the payment was seeded first — the realistic order).
- Registers are strictly read surfaces; no create/void/edit was added; nothing about order/checkout/payment behavior was changed this phase.

## 9. Known Limitations / Not in Scope (unchanged)

- Registers are summaries — no export (CSV/Excel), no nested line items, no GST-return grouping/reporting.
- No e-invoicing/IRN, no invoice/credit-note edit/void flows (immutability is structural).
- Payment register requires a real gateway row; MANUAL payments have no refund linkage.
- Seller config still PENDING → live document creation fails closed until the client decides.
- No changes to refund/webhook/order/cancellation behavior.

## 10. Files Created / Modified by Phase 5.11

**New this phase (verification layer):**
- `backend/src/invoices/invoices-register.controller.spec.ts`
- `backend/src/invoices/invoice-register.service.spec.ts`
- `backend/src/credit-notes/credit-notes-register.controller.spec.ts`
- `backend/src/credit-notes/credit-note-register.service.spec.ts`
- `backend/src/payments/payments-register.controller.spec.ts`
- `backend/src/payments/payment-register.service.spec.ts`
- `docs/phase-5.11-deliverables.md` (this file)

**Pre-existing phase work verified/confirmed in the working tree:**
- Backend register controllers/services/DTOs: `src/invoices/{invoices-register.controller,invoice.service,dto/query-invoices}*`, `src/credit-notes/{credit-notes-register.controller,dto/query-credit-notes}*`, `src/payments/{payments-register.controller,payments.service,dto/query-payments}*`, `src/invoices/{invoice-pdf,invoice-pdf.service}*`, `src/credit-notes/{credit-note-pdf,credit-note-pdf.service}*`, plus their modules/DTOs/specs.
- Backend wiring: `src/app.module.ts`, `src/orders/orders.module.ts`, `src/orders/orders.service.ts` (snapshot created inside the order `$transaction`), `src/medicines/medicines.module.ts`; prior migrations 19–20.
- Frontend: register pages/hooks/services/components under `(staff)`, `(admin)`, `components/registers`, `components/invoices`, `components/credit-notes`, `components/payments`, `hooks/use-{invoice,credit-note,payment}-register.ts`, `services/*`, `components/customer-billing-profile/billing-profile-nudge.tsx`, customer checkout + order-detail invoice/credit-note/PDF blocks.

**Intentionally not created:** any new migration, any DB reset, any destructive SQL, any smoke scripts inside the repo (harness lives in `%TEMP%\opencode\p511\`, excluded), any commit.

## 11. Final Verdict

**Phase 5.11 COMPLETE and ready for QA.** All build/type/lint/test gates green; the full register/PDF/immutability/privacy/authorization surface was exercised against the live compiled backend and produced a correct ₹295.00 EXCLUSIVE inter-state invoice, a verbatim ₹295.00 credit-note reversal, refund metadata in the payment register, valid PDFs, frozen-after-mutation documents, and strict 401/403/404 enforcement — then every fixture was removed and the DB returned to its exact pre-phase baseline (all controlled tables 0; master tables untouched). The only remaining production dependency is the client's GST/config decision (seller profile PENDING), which has carried since Phase 5.7 and is unchanged.