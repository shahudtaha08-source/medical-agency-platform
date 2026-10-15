# Phase 5.8 — Refund / Payment Reconciliation Hardening — Deliverables

**Date:** 2026-09-22
**Status:** Complete — implemented, unit-tested, build/schema verified, and live smoke-tested against the dev database. One additive migration (19 migrations, DB up to date). No public API surface changed: the refund endpoint, its DTO, its authorization, and its status/error semantics are exactly as before; the reconciliation facts (the external Razorpay refund id and its timestamp/amount) are now persisted on the `Payment` row, a provider refund-lookup closes the Phase 4.3 crash window, and invoice-side data is untouched.

## 1. Scope

Hardens the existing Razorpay full-refund lifecycle (`POST /api/orders/:id/payment/refund`, Phase 4.3) so it is **reconcilable and crash-recoverable**:

- A **deterministic provider recovery read** (Razorpay `GET /v1/payments/:id/refunds` via the v2 SDK `payments.fetchMultipleRefund`) performed **before** any refund is created. If the provider already holds an external refund for this payment (the crash-window case), that refund is **adopted** instead of issuing a second one.
- **Audit-grade refund metadata persisted on the `Payment` row**: `provider_refund_id`, `refunded_at`, `refund_amount`, `refund_currency` — written only on the guarded `SUCCEEDED → REFUNDED` transition.
- **Concurrency single-flight** on the existing order-row `SELECT … FOR UPDATE` lock: any number of racing refund calls produce exactly **one** provider lookup and **one** external refund.
- Full-refund-only semantics, invoice immutability, and the Phase 4.3 API contract are preserved unchanged.

No credit notes, no PDFs, no checkout changes, no new endpoints, no auto-triggers, no client tax-policy activation.

## 2. Inspected Architecture (as-is, preserved)

- `Payment` (unique `order_id`): `amount` DECIMAL(12,2), `currency` INR, `status` enum (`PENDING|PROCESSING|SUCCEEDED|FAILED|CANCELLED|REFUNDED`), `provider` enum (`MANUAL|RAZORPAY`), nullable `provider_payment_id`/`provider_order_id`, created/updated timestamps; `invoice → Invoice?` (Phase 5.7, protected by RESTRICT).
- `RazorpayGateway`: the only place the `razorpay` SDK touches the backend; strict shape normalization; `sdk()` lazy (gateway boots without the SDK package; every real call fails fast 503 when unconfigured).
- `PaymentsService.refund`: order-row `SELECT … FOR UPDATE` → payment eligibility check → gateway call → guarded `updateMany SUCCEEDED→REFUNDED`. **Before 5.8, no refund metadata was persisted** — a crash after the provider refunded but before the DB write left an unreconcilable SUCCEEDED payment with no way to know an external refund existed.
- `PaymentsController.refund`: `POST /api/orders/:id/payment/refund`, STAFF/ADMIN roles, empty-body `RefundPaymentDto` (all client fields forbidden → 400), `@HttpCode(200)`.

## 3. Data Model (additive migration)

Four **nullable** columns added to `Payment` (written ONLY on the guarded `SUCCEEDED → REFUNDED` transition, NULL otherwise):

| Prisma field | Column | Type |
|---|---|---|
| `providerRefundId` | `provider_refund_id` | text, nullable |
| `refundedAt` | `refunded_at` | timestamp, nullable |
| `refundAmount` | `refund_amount` | DECIMAL(12,2), nullable |
| `refundCurrency` | `refund_currency` | text, nullable |

Exactly-one-full-refund contract → extending `Payment` (not a separate refund table). `Invoice` / `InvoiceItem` / `OrderBillingSnapshot` schemas untouched.

**Migration file:** `backend/prisma/migrations/20260927000000_add_refund_reconciliation/migration.sql` — additive, 4 `ALTER TABLE payments ADD COLUMN`, no drops/renames, no changes to existing migration files. Applied via `npx prisma migrate deploy` (migrations 19/19, `migrate status` up to date). `prisma validate` ✓, `prisma generate` ✓. Live columns confirmed via an `information_schema` probe (14 columns on `payments`).

(Shadow-DB `migrate diff` was attempted for byte-exact verification but the dev DATABASE_URL user lacks database-creation privilege and the `postgres` superuser password is absent — verification completed instead via `migrate status` + live column probe, both green.)

## 4. Refund Reachability / Authorization (unchanged)

`POST /api/orders/:id/payment/refund` semantics preserved exactly:

| Case | Result |
|---|---|
| Anonymous | 401 |
| CUSTOMER (any) | 403 |
| STAFF / ADMIN with a body field (e.g. `amount`) | 400 (DTO forbids all fields) |
| Payment `provider = MANUAL` | 400 (controlled unsupported) |
| RAZORPAY `PENDING / PROCESSING / FAILED / CANCELLED` | 409 |
| RAZORPAY `SUCCEEDED`, no provider payment id | 400/409 per existing logic |
| RAZORPAY `REFUNDED` | idempotent 200, returns existing refund metadata, **zero provider calls** |
| RAZORPAY `SUCCEEDED` happy path | 200 with `providerRefundId`/`refundedAt`/`refundAmount`/`refundCurrency` |
| Provider lookup/refund failure | 503 (never 500, no provider body leak) |

## 5. Provider Recovery Lookup (`RazorpayGateway.lookupRefund`)

- Determines, **before any refund is created**, whether Razorpay already holds a refund for `Payments.provider_payment_id` (`GET /v1/payments/:id/refunds` / `payments.fetchMultipleRefund(paymentId, { count: 100 })` in SDK v2.9.8).
- **Strict matching (never blindly adopted):**
  - only refund ids shaped like a real refund (`rfnd_*`) are considered;
  - a match requires `amount == amountPaise` AND `currency == "INR"` — the authoritative full amount;
  - any exact match → `{ found: true, refund }` (adopt);
  - no refunds at all → `{ found: false, reason: "none" }` (safe to create);
  - refunds exist but none matches → `{ found: false, reason: "mismatch" }` (caller fails closed).
- SDK-level failure or a non-array list response → `ServiceUnavailableException` (503) with a fixed message; never a 500, never a leaked provider body.
- The v2 SDK exposure was verified against the published `razorpay-node` v2.9.8 source (`payments.fetchMultipleRefund`).

## 6. `PaymentsService.refund` Execution Order (single-flight)

Within the existing order-row `SELECT … FOR UPDATE` transaction:

1. read payment for the order;
2. `REFUNDED` → return the existing payment (idempotent, no provider calls);
3. eligibility check (provider/status/payment id), amount derived from `Payment.amount` → `amountPaise`;
4. `gateway.lookupRefund({ paymentId, amountPaise })`;
   - `found: true` → **adopt** the external refund (recovery), skip create;
   - `reason: "mismatch"` → `ConflictException` ("already has a Razorpay refund that does not match the expected full refund"), payment stays SUCCEEDED;
   - 503 → propagate, payment stays SUCCEEDED;
   - `reason: "none"` → `gateway.createRefund({ paymentId, amountPaise })` → normalize (id `rfnd_*`, exact amount+INR) or 503;
5. guarded `updateMany(orderId, SUCCEEDED → REFUNDED )` writing `providerRefundId`, `refundedAt` (now), `refundAmount` (= `Payment.amount`), `refundCurrency` ("INR"); if the guarded update affects **zero** rows → `ConflictException` (pathological race on an in-flight refund).

**Why exactly one external refund under concurrency:** every refund serializes on the order-row lock, so the provider lookup + create for a given payment happen strictly before any competing caller can act on it. A racing caller that arrives after the first commits sees `REFUNDED` and short-circuits. Observed live: two simultaneous staff/admin refunds → one lookup, one create, both 200.

**Crash window (honest):** Razorpay's refund endpoint has **no documented server-side idempotency key**. The lookup narrows the wedge to: refund created on the provider AND the create response AND a subsequent retry's lookup are all lost/ invisible. In that residual case a retry will still create a second refund — exactly-once external execution is **not** claimed (documented in the code). Mitigations in place: the lookup-first order makes the common crash-recovery path deterministic, and mismatch fail-closed prevents a partial/conflicting refund from being treated as success.

## 7. Reconciliation Facts (audit-grade, no secrets)

Persisted and returned (staff/admin, and the order owner via their own `GET`/payment response): `providerRefundId`, `refundedAt`, `refundAmount` (2-dp string via `toFixed(2)`), `refundCurrency`. No credentials, signatures, or provider bodies are ever serialized. `refundAmount` always equals the authoritative `Payment.amount`; the DTO prevents any client-supplied amount.

## 8. Invoice Interaction (immutability preserved)

Refunding writes **only** the `payments` row. It does not create, update, or delete `Invoice`/`InvoiceItem`/`OrderBillingSnapshot` rows, does not change order status, and performs no inventory/cart mutations. Verified in unit tests and live (see §14/§15).

## 9. Error Surface

- `ConflictException` (409) — ineligible lifecycle, duplicated call won the race, or provider holds a non-matching refund (reconciliation issue).
- `ServiceUnavailableException` (503) — unconfigured gateway, SDK/network failure, malformed provider response, or lookup/refund confirmation failure. Fixed messages, no body leak, never a 500.
- `BadRequestException` (400) — body fields and MANUAL providers, as before.

## 10. Frontend

- `frontend/src/types/payment.ts` — `Payment` gains `providerRefundId`, `refundedAt`, `refundAmount`, `refundCurrency` (nullable, reconciliation-only; no credentials).
- `frontend/src/components/orders/order-payment-control.tsx` — the STAFF/ADMIN payment panel renders the four refund reconciliation rows (Refund ID, Refunded amount via `fmtINR`, Refund currency, Refunded at via `fmtDate`) when a refund exists. Customer-facing `PaymentCheckout` is unchanged.
- Frontend checks: `npx tsc --noEmit` ✓, `npm run lint` ✓, `npm run build` ✓.

## 11. Test Matrix & Results

**Backend full suite: 612 passed / 33 suites** (`npx jest`, was 596 pre-phase). New coverage:

- `razorpay.gateway.spec.ts` — `lookupRefund` block: no refunds → `found:false/"none"`; exact match → adopted; wrong **amount** → `mismatch`; wrong **currency** → `mismatch`; stray non-`rfnd_*` ids ignored → `none`; SDK failure → 503 with no leak; malformed (non-list) response → 503; SDK called with `(paymentId, { count: 100 })`; unconfigured gateway → 503.
- `payments.service.spec.ts` — new refund tests: reconciliation metadata persisted (status `REFUNDED`, `providerRefundId`, `refundedAt` `Date`, `refundAmount` "180.00", `refundCurrency` INR, exposed on the response); lookup called with `{ paymentId, amountPaise }` **before** create; crash-window **adoption** (no `createRefund`, metadata from the external refund); **mismatch** → `ConflictException`, stays `SUCCEEDED`; lookup **503** → stays `SUCCEEDED`; `REFUNDED` retry → **zero provider calls**; concurrent refunds → exactly one lookup + one create; refund writes **only** the payments row (no order/inventory/stockMovement writes).

All existing payments/invoices/orders/invoicing tests continue to pass unchanged.

## 12. Live Smoke Test (dev DB, faked gateway, no real money, script-only — not staged)

Booting the real compiled backend (`dist`), global prefix `api` + `ValidationPipe` + real JWT auth on the real Nest HTTP server, with the **real `RazorpayGateway` instance patched to an in-memory fake** (lookup/create calls recorded; no network, no credentials, no real money). Controlled temp orders + payments created directly, all deleted in cleanup:

- `A` authz/eligibility (no provider calls allowed): 401 anon · 403 customer · 400 body-with-amount · 400 MANUAL · 409 for PENDING/PROCESSING/FAILED/CANCELLED — `lookupCalls === 0` ✓
- `B` happy full refund: 200 `REFUNDED`, `rfnd_smoke_*`, `refundAmount` "100.00", `refundCurrency` INR, `refundedAt` set; DB row matches; exactly one lookup + one create; **idempotent retry** 200 with the same refund id and **no** additional provider calls ✓
- `C` crash-window recovery: provider reports existing exact refund (`rfnd_adopt_1`, 10000 paise) → 200 adopted, **no** second create ✓
- `D` mismatch: provider reports non-matching refunds → 409, payment stays `SUCCEEDED`/null metadata ✓
- `E` lookup failure → 503, payment stays `SUCCEEDED`/null ✓
- `F` single-flight: `Promise.all` staff + admin → 200/200, exactly one lookup and one create ✓
- `G` refund leaves order/invoice/billing/inventory untouched: 0 invoice rows, 0 billing snapshots, order status `PENDING`, 0 stock movements ✓
- `SMOKE_OK`; final counts all 0 (payments/orders/order_items/invoices/invoice_items/snapshots/stock_movements); real business profile untouched.

## 13. Invariants (verified)

1. Full refund only; amount always `= Payment.amount`, never client-derived.
2. `REFUNDED` requires a confirmed external refund (`rfnd_*`, exact amount, INR) — no provider response is ever accepted without strict normalization.
3. Reconciliation metadata is persisted exactly once with the `SUCCEEDED → REFUNDED` transition, and identity-preserved on retries.
4. Lookup-before-create; consume/adopt before any risk of a second external refund; mismatch fails closed.
5. Concurrency single-flight on the order-row lock → one lookup + one create per payment.
6. Refund touches only `payments`; invoices/snapshots/orders/inventory are immutable helpers of the refund.
7. Errors are 400/409/503 with fixed messages — never a 500, never a leaked provider body or credential.
8. No public API surface, DTO, or auth rules changed.

## 14. Migration & DB State Confirmation

- One additive migration `20260927000000_add_refund_reconciliation`; `prisma validate` ✓, `migrate status`: 19/19 up to date, `prisma generate` ✓.
- Post-phase DB counts (dev): manufacturers 7,648 · medicines 253,973 · users 11 · import_batches 1 · business_profiles 1; and **0** rows in: orders · order_items · payments · inventory_batches · stock_movements · shop_medicines · carts · cart_items · suppliers · app_meta · customer_billing_profiles · medicine_tax_classifications · order_billing_snapshots · invoices · invoice_items · invoice_number_counters.
- Live `business_profiles` remains PENDING/PENDING/null (untouched).

## 15. Backup

`backend/backup-pre-refund-reconciliation-2026-09-22T17-47-30-785Z.sql` (53,356,784 bytes) taken via `pg_dump` **before** any schema mutation this phase. Untracked, not staged, not committed.

## 16. NOT a Refund / Tax Compliance Certification

This is an engineering hardening. Razorpay remains the source of truth for money movement; the restored `providerRefundId`/`refundedAt`/`refundAmount` fields are for reconciliation, not proof of payout. Regulated/tax treatment of refunds (GST on refunds, ledgering) is not addressed here and is out of scope.

## 17. Known Limitations

- Razorpay refund endpoint has no server-side idempotency key → residual crash window (create + response + follow-up lookup all lost) can still duplicate a refund; documented in code.
- `lookupRefund` reads up to `count: 100` refunds; pathological >100-refund payments are not fully enumerated.
- Refund metadata is only populated by the guarded transition; a pre-existing legacy `REFUNDED` row without metadata is returned as-is (no backfill).
- No credit notes, refund listing, reconciliation report, or customer-facing refund detail beyond the payment state.

## 18. Recommended Next Phase

- **Phase 5.9:** staff/admin refund/payment reconciliation list and export, and (once client data exists) invoice/reconciliation integration. **Not started.**

## Regression, Build, and Audit Results

- Backend full suite: **612 passed / 33 suites** ✓; backend `npm run build` ✓; `npx prisma validate` ✓; `migrate status` 19/up-to-date; `prisma generate` ✓.
- Frontend: `npx tsc --noEmit` ✓, `npm run lint` ✓, `npm run build` ✓.
- Live smoke: `SMOKE_OK`; all controlled tables restored to 0; real business profile untouched.

## Files Created / Modified

**Backend — new:**
- `backend/prisma/migrations/20260927000000_add_refund_reconciliation/migration.sql`

**Backend — modified:**
- `backend/prisma/schema.prisma` (Payment + 4 nullable refund-reconciliation fields)
- `backend/src/payments/razorpay/razorpay.gateway.ts` (`RazorpayRefundLookupInput`/`RazorpayRefundLookupResult`, `lookupRefund`, doc-comment updates)
- `backend/src/payments/razorpay/razorpay.gateway.spec.ts` (lookupRefund tests)
- `backend/src/payments/payments.service.ts` (`lockAndRefund` lookup-first + metadata persistence, `PaymentResponse`/`PaymentRow`/`formatPayment`, `refund` doc)
- `backend/src/payments/payments.service.spec.ts` (refund harness defaults + new refund tests)

**Frontend — modified:**
- `frontend/src/types/payment.ts` (reconciliation fields)
- `frontend/src/components/orders/order-payment-control.tsx` (staff/admin refund reconciliation rows)

**Docs:** `docs/phase-5.8-deliverables.md` (this file).

**Intentionally unchanged:** `RefundPaymentDto`, `PaymentsController`, invoice module, order cancellation, checkout, customer-facing payment UI.

No commit made; nothing staged. Backup of the pre-5.8 DB remains untracked.

## Unresolved Client Dependencies (unchanged, still pending)

- GST registration status / GSTIN (seller) — live value `PENDING`/null.
- Per-medicine HSN + GST rates (and cess policy if any).
- GST-inclusive vs GST-exclusive pricing (`pricingTaxMode`) — live value `PENDING`.
- B2C vs B2B handling.
- CA confirmation regarding GST/e-invoicing/refund treatment.

**Stopping after Phase 5.8 — Phase 5.9 is not started.**