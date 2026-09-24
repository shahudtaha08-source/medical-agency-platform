# Phase 5.3 — Customer Billing Profile Foundation — Deliverables

## 1. Files created / modified

### Backend (created)
- `backend/prisma/migrations/20260923000000_add_customer_billing_profile/migration.sql` — ONE additive migration.
- `backend/src/customer-billing-profile/customer-billing-profile.module.ts`
- `backend/src/customer-billing-profile/customer-billing-profile.controller.ts`
- `backend/src/customer-billing-profile/customer-billing-profile.service.ts`
- `backend/src/customer-billing-profile/dto/update-customer-billing-profile.dto.ts`
- `backend/src/customer-billing-profile/customer-billing-profile.service.spec.ts`
- `backend/src/customer-billing-profile/dto/update-customer-billing-profile.dto.spec.ts`

### Backend (modified)
- `backend/prisma/schema.prisma` — added `CustomerBillingProfile` model + `User.billingProfile` relation.
- `backend/src/app.module.ts` — registered `CustomerBillingProfileModule`.

### Frontend (created)
- `frontend/src/types/customer-billing-profile.ts`
- `frontend/src/services/customer-billing-profile.service.ts`
- `frontend/src/hooks/use-customer-billing-profile.ts`
- `frontend/src/components/customer-billing-profile/customer-billing-profile-settings.tsx`

### Frontend (modified)
- `frontend/src/app/(customer)/customer/profile/page.tsx` — integrated the billing section into the existing `/customer/profile` (no duplicate page, no nav change needed — "My Profile" already exists).

### Docs
- `docs/phase-5.3-deliverables.md` (this file)

## 2. Schema changes (`backend/prisma/schema.prisma`)
- New model `CustomerBillingProfile` (map `customer_billing_profiles`):
  - `id` (Int, PK, autoincrement)
  - `userId` (Int, UNIQUE, FK → `users.id` ON UPDATE CASCADE ON DELETE CASCADE)
  - `fullName`, `businessName`, `gstin`, `addressLine1`, `addressLine2`, `city`, `state`, `stateCode`, `pincode`, `phone`, `email` — ALL nullable
  - `createdAt` / `updatedAt`
- Added relation `User.billingProfile CustomerBillingProfile?` (1:1).
- User remains the sole authentication source — the billing profile holds NO password/credential and carries no login authority.

## 3. Migration
- **Single additive migration**: `20260923000000_add_customer_billing_profile`.
- Contents: `CREATE TABLE customer_billing_profiles` + one `CREATE UNIQUE INDEX customer_billing_profiles_user_id_key` + one FK constraint. **No seed data.**
- Applied via `prisma migrate deploy`; `prisma generate` ran; `prisma migrate status` = 15 migrations, "Database schema is up to date!". `prisma validate` passes.
- No existing migration, table, column, index, constraint, or row was modified.

## 4. API endpoints
- `GET /api/customer/billing-profile` → own billing data (CUSTOMER only)
- `PATCH /api/customer/billing-profile` → own billing data (CUSTOMER only)

## 5. Authorization behavior
- `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles(Role.CUSTOMER)` on both routes.
- Unauthenticated → **401**.
- STAFF / ADMIN → **403** (no staff/admin view of customer billing in this phase).
- **Ownership by design**: the route has NO userId path/query/body parameter. `@CurrentUser()` injects the JWT-derived id and the service uses it as the ONLY key for find/upsert. A body attempting `{ userId: ... }` is rejected **400** by the global ValidationPipe (`forbidNonWhitelisted`). A customer cannot address another customer's profile.
- No public customer directory, no billing exposure through catalog/medicine endpoints.

## 6. Validation (structural only — no government registry checks)
- GSTIN: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$`
- Pincode: `^[1-9][0-9]{5}$` (Indian 6-digit)
- stateCode: `^[A-Z0-9]{2}$` (2-char structural)
- phone: `^\+?[0-9]{10,15}$`
- email: `@IsEmail()`
- Text fields: `IsString` + `IsNotEmpty` + `Matches(/\S/)` + `MaxLength`
- Unknown fields → 400. GSTIN/businessName NOT mandatory — B2C never forced.
- An empty PATCH payload → 400 (service-level no-op guard).

## 7. Frontend route
- `/customer/profile` (existing route, integrated — not duplicated). Nav entry "My Profile" already present.
- Personal section prefilled from the real authenticated `account` identity; Billing fields show `Not provided` until saved.
- The exact note is displayed: "GSTIN and business details are optional unless required by the customer's billing type. Final GST/invoice rules will be applied after business configuration is confirmed."
- Save sends ONLY changed fields; no fake placeholder values are inserted.

## 8. Tests
- New targeted: **29 tests** passing
  - `customer-billing-profile.service.spec.ts` (GET composed view; first-save creates exactly the supplied fields + JWT userId; partial update; null clears; empty payload → 400; JWT-id-only ownership; structural GSTIN stored as-is; access-tracking proxy proves ONLY `customerBillingProfile` + `user` are touched; controller metadata = CUSTOMER-only, JWT+Roles guards, no public variant)
  - `update-customer-billing-profile.dto.spec.ts` (valid payloads incl. optional GSTIN/businessName; all-null; structural GSTINs; rejects invalid GSTIN/pincode/stateCode/phone/email; unknown fields incl. `userId`, `hsn`, `gstRate` → 400; no defaults invented)
- **Full backend suite: 449 tests passing** (was 420 before this phase, +29).
- Backend `npm run build` passes.

## 9. Build / quality results
- `prisma validate` — valid; `prisma generate` — OK
- Targeted tests (customer-billing-profile) — 29 pass
- Full backend tests — **449 pass**
- Backend `npm run build` — pass
- Frontend `npx tsc --noEmit` — clean
- Frontend `npm run build` — pass (`/customer/profile` emitted)
- Frontend `npm run lint` — ✔ No ESLint warnings or errors

## 10. Live smoke test (real app + real DB, cleaned up afterward)
```
GET unauth           => 401 ✓
GET staff            => 403 ✓
GET customer (empty) => 200 ✓ (profile: null, account: real identity)
PATCH bad gstin      => 400 ✓
PATCH bad pincode    => 400 ✓
PATCH with userId    => 400 ✓
PATCH empty body     => 400 ✓
PATCH valid          => 200 ✓ (row created; gstin/businessName remain null — nothing invented)
GET customer (saved) => 200 ✓ (profile.pincode persisted)
cleanup (DELETE)     => 1 row removed, table restored to empty
```
The smoke row was deleted afterward so no fake billing data remains.

## 11. DB counts before / after (identical)
```
manufacturers 7648      | medicines 253973 | users 11  | orders 0 | order_items 0
payments 0              | inventory_batches 0 | stock_movements 0 | shop_medicines 0
carts 0                 | cart_items 0     | suppliers 0 | import_batches 1 | app_meta 0
business_profiles 1     | customer_billing_profiles 0 (new table, EMPTY — no seed data)
```

## 12. Resulting DB state
- `business_profiles` unchanged: exactly **1 row** (the Phase 5.2 lazy singleton, all client data NULL / PENDING).
- `customer_billing_profiles`: table exists with exactly the 16 intended columns (verified via `information_schema`), ONE unique index on `user_id` plus PK, ONE FK to `users(id)` ON DELETE CASCADE. **0 rows** — empty until a customer actually saves billing information. No fake addresses/identifiers anywhere.
- Backup taken before migration: `backend/backup-pre-business-profile-2026-09-22T04-06-39-653Z.sql` (~170 MB).

## 13. Limitations / out of scope (confirmed NOT added)
- NO tax calculation, NO CGST/SGST/IGST/CESS, NO HSN/GST-rate logic.
- NO invoice generation, numbering, PDF, credit notes, IRN, QR, or e-invoice submission.
- NO GSTIN/ownership verification against government registries (structural only).
- NO billing snapshotting onto Order/OrderItem (future phase).
- NO staff/admin customer-billing directory.

## 14. Status
- Phase 5.3 complete and verified. Stopped — Phase 5.4 not started.