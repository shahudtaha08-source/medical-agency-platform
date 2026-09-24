# Phase 5.2 — GST / Invoice Configuration Foundation — Deliverables

## 1. Schema (`backend/prisma/schema.prisma`)
- New enum `GSTRegistrationStatus` = `PENDING | REGISTERED | NOT_REGISTERED`
- New enum `PricingTaxMode` = `PENDING | INCLUSIVE | EXCLUSIVE`
- New model `BusinessProfile` (map `business_profiles`): singleton `id Int @id`; all client fields nullable (`legalName, tradeName, gstin, pan, addressLine1, addressLine2, city, state, stateCode, pincode, phone, email`); enums non-null defaulting `PENDING`; `b2bEnabled`/`eInvoicingEnabled` nullable tri-state (never default `false`); `createdAt`/`updatedAt`.

## 2. Migration
- `backend/prisma/migrations/20260922000000_add_business_profile/migration.sql` — **one additive migration**: 2 `CREATE TYPE` + 1 `CREATE TABLE`, **no data inserts**. Applied via `prisma migrate deploy`; `prisma migrate status` = 14 migrations, up to date; `prisma validate` + `prisma generate` clean. No existing migration modified.

## 3. Backend module (`backend/src/business-profile/`)
- `GET /api/business-profile`, `PATCH /api/business-profile` — both `@UseGuards(JwtAuthGuard, RolesGuard)` `@Roles(STAFF, ADMIN)`; registered in `app.module.ts`.
- Singleton semantics: profile fixed `id = 1`, **materialized lazily** on first read as an all-NULL / `PENDING` placeholder; no seed row in migration.
- `PATCH` writes only present fields; `null` clears a field; empty body → `400 BadRequest`; all requested fields persisted transactionally; racing first reads handled via `P2002` re-read.

## 4. Validation (structural only — no govt cross-checks)
- Plus-validatable DTO regexes: GSTIN `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`; PAN `^[A-Z]{5}[0-9]{4}[A-Z]$`; pincode `^[1-9][0-9]{5}$`; stateCode `^[A-Z0-9]{2}$`; phone `^\+?[0-9]{10,15}$`; email standard. `GSTRegistrationStatus`/`PricingTaxMode` must be enum values. `forbidNonWhitelisted` rejects unknown keys.

## 5. PENDING semantics
- No value is ever invented or defaulted to a "real" registry state. `null` + `PENDING` **_means_** "not yet provided / unknown". No fake GSTIN/PAN/HSN anywhere.

## 6. Frontend
- `frontend/src/types/business-profile.ts`, `services/business-profile.service.ts`, `hooks/use-business-profile.ts`, `components/business-profile/business-profile-settings.tsx` (dirty-tracking saves only changed fields; renders "Client information pending" for unknown).
- Pages: `frontend/src/app/(staff)/staff/settings/business-profile/page.tsx`, `frontend/src/app/(admin)/admin/settings/business-profile/page.tsx`.
- Nav: "Business Profile" (Settings icon) added to both `(staff)/layout.tsx` and `(admin)/layout.tsx`.

## 7. Tests
- New: `business-profile.service.spec.ts` + `dto/update-business-profile.dto.spec.ts` — **34 tests pass**.
- Full backend suite: **420 tests pass**; backend `npm run build` passes. (Backend has no ESLint config; skipped.)

## 8. Frontend quality
- `npx tsc --noEmit` clean; `npm run build` passes (routes `/staff/settings/business-profile`, `/admin/settings/business-profile` emitted); `npm run lint` → "No ESLint warnings or errors".

## 9. Live smoke test (real app + real DB)
```
GET unauth        => 401 ✓
GET customer      => 403 ✓
GET staff         => 200 ✓ placeholder (all null / PENDING)
PATCH bad gstin   => 400 ✓
PATCH empty body  => 400 ✓
PATCH admin       => 200 ✓
PATCH revert null => 200 ✓
```
Note: used the same global `ValidationPipe` as `main.ts`; a first buggy run (no pipe) stored `"not-a-gstin"` which was then cleared by the revert step — final row is clean.

## 10. DB safety & counts (identical pre/post migration)
```
manufacturers 7648 | medicines 253973 | users 11 | orders 0 | order_items 0 | payments 0
inventory_batches 0 | stock_movements 0 | shop_medicines 0 | carts 0 | cart_items 0
suppliers 0 | import_batches 1 | app_meta 0
```

## 11. Resulting DB state
- `business_profiles` = **exactly 1 row** (`id=1`): all 13 client fields `NULL`, `gst_registration_status` and `pricing_tax_mode` = `PENDING`, `b2b_enabled`/`e_invoicing_enabled` = `NULL`. Column-level schema verified via information_schema.

## 12. Backup
- `backend/backup-pre-business-profile-2026-09-22T03-47-58-099Z.sql` (~170 MB) taken before the migration.

## 13. Unresolved limitations
- No B2B/e-invoice engine, no tax computation, no GSTIN/PAN authority verification — intentionally out of scope (Phase 5.3).

## 14. Status
- Phase 5.2 complete and verified. Stopped — Phase 5.3 not started.