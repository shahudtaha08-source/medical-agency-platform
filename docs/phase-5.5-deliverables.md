# Phase 5.5 — Immutable Seller/Buyer Snapshot + Place of Supply Foundation — Deliverables

**Date:** 2026-09-22
**Status:** Complete — implemented, tested, smoke-verified, DB verified.

## 1. Decisions & Rationale

Phase 5.5 prepares the architecture for a future invoice phase (NOT part of this phase) by introducing an **immutable snapshot of the seller + buyer + place of supply** captured at a point in time for an order. The core decision is *when and by whom* a snapshot is created:

**Decision: snapshots are created ONLY by a protected internal service method** (`OrderBillingSnapshotService.create(orderId)`) — there is **no public create/edit/delete API**. A read-only `GET` is exposed to STAFF/ADMIN for verification.

Rationale:

| Concern | Choice |
| --- | --- |
| Who owns snapshot creation? | The backend service `create(orderId)`, called by a future invoice phase (or an operator `POST` added in that phase). Customers and admins cannot create/edit via HTTP. |
| Snapshot identity | 1:1 with the order (`orderId UNIQUE`) — one order, one frozen billing record; rebuilt or changed only via a later additive phase. |
| Composition source | Seller from the live `BusinessProfile` singleton (id=1); buyer from the order owner's `CustomerBillingProfile` (keyed by `order.userId`). The order is the addressable entity — ownership is always **derived from the Order row**, never supplied by the caller. |
| Place of supply | Resolved from the **buyer's billing state / stateCode** at capture time. It is **never inferred** from pincode, phone prefix, GSTIN, IP address, browser locale, or any external API — only from explicit billing-province data. |
| Backfill / auto-creation | **None.** No auto-snapshot for existing orders, no backfill, no trigger wired into order creation this phase (documented in §17). |
| Missing client data | Every column is nullable; missing profile fields → `NULL`. GSTIN/business name are **optional** and B2B is **not assumed** — a missing GSTIN is simply `NULL`, never fabricated. |
| Precedent | Matches Phase 5.2/5.3/5.4: additive-only migration, honest `NULL`-pending state, never invent data. |

## 2. Additive Migration Summary

| | |
| --- | --- |
| Migration | `backend/prisma/migrations/20260925000000_add_order_billing_snapshot/migration.sql` |
| Applied | `npx prisma migrate deploy` — **17** migrations now applied; `migrate status` = "Database schema is up to date!" |
| New table | `order_billing_snapshots` |
| Key columns | `id` (identity PK), `order_id` (`INT NOT NULL`, **UNIQUE**), 10 `seller_*` fields, 11 `buyer_*` fields, `place_of_supply_state`, `place_of_supply_state_code`, `created_at` |
| Constraints/indexes | PK (`id`), **UNIQUE** on `order_id`, FK `order_id → orders(id) ON UPDATE CASCADE ON DELETE CASCADE` |
| Datatype mapping | All profile fields `text` / `varchar` variants, `created_at` `timestamptz NOT NULL DEFAULT now()` — verified via `information_schema` |

**The migration is purely additive.** It only `CREATE TABLE`s the new snapshot table plus its index and FK. No existing table, column, index, constraint, or row is altered, dropped, or re-typed.

## 3. Schema Changes (Prisma)

- `backend/prisma/schema.prisma`:
  - New model `OrderBillingSnapshot` (mapped to `order_billing_snapshots`, `orderId @unique`, `seller*`/`buyer*`/`placeOfSupplyState*` nullable strings, relation to `Order` with `onDelete: Cascade`).
  - `Order` gained one relation line: `billingSnapshot OrderBillingSnapshot?` (additive; no column change).
- `prisma validate` ✓, `prisma generate` ✓.

## 4. Backend Service Design (protected, transactional, idempotent)

`backend/src/order-billing-snapshot/order-billing-snapshot.service.ts` — exposed **two** methods only:

- `find(orderId)` → returns the snapshot or `null`; throws `NotFoundException` when the **order does not exist** (checked before any read/write).
- `create(orderId)` → composes and persists the snapshot transactionally (`$transaction`), **idempotently**:
  1. Order missing → `404`/`NotFoundException` before any read or write.
  2. Snapshot already exists → returns the existing row unchanged (no update, no replace).
  3. Under a P2002 race (two creators) → re-reads and returns the winner; never overwrites.
  4. Seller copy from `businessProfile.findFirst({ where: { id: 1 } })`; buyer copy from `customerBillingProfile.findUnique({ where: { userId: order.userId } })`.
  5. Place of supply = buyer `state` / `stateCode` (both `NULL` when no billing profile exists).
  6. Missing fields → `NULL`. **No** GSTIN/PAN/business-name fabrication, no B2B assumption.

**Immutability:** the service has no update/delete method; the snapshot row is only ever read or created. Once created, later changes to `BusinessProfile` or `CustomerBillingProfile` cannot alter it (verified in unit tests and live smoke §11).

**Access isolation:** a Prisma access-tracking proxy test proves the service touches only `order`, `orderBillingSnapshot`, `businessProfile`, `customerBillingProfile` — never payments, inventory, stock movements, carts, medicines, or shop catalog.

## 5. Backend Endpoint Summary

New read-only sub-resource of `/api/orders` (separate `OrderBillingSnapshotModule`):

- `GET /api/orders/:orderId/billing-snapshot` — STAFF/ADMIN only.
  - Returns the snapshot, or `null` (empty `{}` via supertest) when the order has no snapshot yet — **never materializes** a snapshot.
  - Missing order → `404`.

Implemented in:
- `backend/src/order-billing-snapshot/order-billing-snapshot.controller.ts`
- `backend/src/order-billing-snapshot/order-billing-snapshot.service.ts`
- `backend/src/order-billing-snapshot/order-billing-snapshot.module.ts`
- Registered in `backend/src/app.module.ts`.

There is **no** `POST`/`PATCH`/`DELETE` route and no customer-facing snapshot API of any kind.

## 6. Authorization Matrix

| Caller | GET `/api/orders/:orderId/billing-snapshot` |
| --- | --- |
| Unauthenticated | `401` |
| CUSTOMER | `403` |
| STAFF | `200` (snapshot or `null`) / `404` |
| ADMIN | `200` (snapshot or `null`) / `404` |

- Controller-level `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles(Role.STAFF, Role.ADMIN)`; CUSTOMER deliberately absent.

## 7. Place of Supply Resolution

- Source: **only** `CustomerBillingProfile.state` + `stateCode` of the order owner.
- Never inferred from pincode, phone prefix, GSTIN, IP, browser locale, or external geolocation APIs.
- Both are nullable: no billing-profile row, or blank state fields, produce `NULL` place of supply — never a guessed default such as "GSTIN state" or the seller's state.
- These fields are storage/verification groundwork only; **no GST determination or tax logic consumes them in Phase 5.5.**

## 8. Immutability & Idempotency Guarantees

| Guarantee | Enforced by |
| --- | --- |
| One snapshot per order | `order_id UNIQUE` + code never creates past the first |
| Idempotent create | existing-row short-circuit + P2002 race→re-read-winner |
| No mutation after creation | no update/delete method on the service; read-only HTTP surface |
| Frozen against later profile edits | snapshot stores copies at capture time; live profiles are only read at creation |
| Cascade ownership | deleting an order removes its snapshot (`ON DELETE CASCADE`) |

## 9. Test Matrix (new in this phase)

| Suite | Cases | Result |
| --- | --- | --- |
| `order-billing-snapshot.service.spec.ts` | 24 | PASS |

Service cases cover the full 20-point matrix, including: seller/buyer/place-of-supply copies; missing profiles → `NULL`; GSTIN optional (never fabricated); B2B not assumed; 1:1 constraint; idempotent duplicate create; P2002 race returns winner exactly once; unknown order → 404 before any read/write; profile changes after snapshot do NOT alter it; everything runs in a single `$transaction`; no update/delete methods exist; access-tracking proxy proves only the four allowed models are touched.

| Suite | Cases | Result |
| --- | --- | --- |
| `order-billing-snapshot.controller.spec.ts` | 4 (guards metadata, STAFF/ADMIN roles, route path `orders/:orderId/billing-snapshot`, read-only surface — no create/patch/delete, no `__route_args__`) | PASS |

### Full suite counts
- Before: **480 passing** (Phase 5.4 end state), 27 suites.
- After: **504 passing**, 29 suites — **+24 new**.
- `npm run build` (Nest) ✓.

## 10. Smoke Test Evidence (live, against real services + real DB)

Ran `smoke-order-billing-snapshot.js`: created a **controlled test Order + temporary CustomerBillingProfile** (state Karnataka / code 29), exercised the endpoint, then deleted the order (cascade) and the profile. Seller profile (`BusinessProfile` id=1) was **never modified** — its live `NULL` state became the honest `NULL` seller copy.

| # | Call | Result | Expected |
| --- | --- | --- | --- |
| 1 | GET unauth | `401` | 401 |
| 2 | GET customer | `403` | 403 |
| 3 | GET missing order | `404` | 404 |
| 4 | GET staff (no snapshot) | `200`, body `{}` | 200 null |
| 5 | `service.create(orderId)` | seller `legalName` `null` (pending), buyer `gstin` copied, POS `29` | composed |
| 6 | GET staff (snapshotted) | `200`, `buyerFullName: "Smoke Test Buyer"`, POS `29` | 200 |
| 7 | GET staff (after buyer profile changed to Gujarat/24 post-create) | `200`, STILL `"Smoke Test Buyer"` / POS `29` | **immutable** |
| 8 | duplicate `service.create(orderId)` | same orderId, rows for order = `1` | idempotent |
| 9 | cleanup | `orders_left: 0`, `snapshots_left: 0`, `billing_profiles_left: 0` | all 0 |

After cleanup **`order_billing_snapshots` = 0 rows** again — the smoke row (and its temporary buyer GSTIN) was removed; nothing persists.

## 11. Schema Verification (post-migration, `information_schema` / `pg_*`)

- `order_billing_snapshots`: `id` (int identity, NOT NULL), `order_id` (int, NOT NULL, **UNIQUE**), `seller_legal_name/trade_name/gstin/pan/address_line1/address_line2/city/state/state_code/pincode` (nullable text), `buyer_full_name/business_name/gstin/email/phone/address_line1/address_line2/city/state/state_code/pincode` (nullable text), `place_of_supply_state` + `place_of_supply_state_code` (nullable text), `created_at` (NOT NULL, default now()).
- Indexes: PK (`id`); **unique** `order_id` (`order_billing_snapshots_order_id_key`).
- Constraints: FK `order_id → orders(id) ON UPDATE CASCADE ON DELETE CASCADE` (verified in `information_schema`).

## 12. Data Verification (pre/post — everything unchanged)

| Table | Pre-migration | Post-migration (after smoke cleanup) |
| --- | --- | --- |
| manufacturers | 7,648 | 7,648 |
| medicines | 253,973 | 253,973 |
| users | 11 | 11 |
| import_batches | 1 | 1 |
| business_profiles | 1 | 1 |
| customer_billing_profiles | 0 | 0 |
| medicine_tax_classifications | 0 | 0 |
| **order_billing_snapshots** | (table did not exist) | **0** |
| orders / order_items / payments / inventory_batches / stock_movements / shop_medicines / carts / cart_items / suppliers / app_meta | 0 each | 0 each |

- No snapshot exists for any order (0 orders exist), proving **no auto-snapshot / backfill** occurred.
- Backup (Phase 5.5 pre-migration): `backend/backup-pre-business-profile-2026-09-22T09-26-20-615Z.sql` (~170 MB).

## 13. Frontend Integration

| File | What changed |
| --- | --- |
| `frontend/src/types/order-billing-snapshot.ts` | `OrderBillingSnapshot` type — all 24 fields, all nullable except id/orderId/createdAt |
| `frontend/src/services/order-billing-snapshot.service.ts` | `fetchOrderBillingSnapshot(orderId)` (+ human-safe 401/403/404 error mapper); **read-only** client |
| `frontend/src/hooks/use-order-billing-snapshot.ts` | `useOrderBillingSnapshot(orderId)` — read-only query, no invalidation/mutation |
| `frontend/src/components/orders/order-billing-snapshot.tsx` | **Read-only** "Billing Snapshot" viewer: seller / buyer / place-of-supply rows, "—" for pending `NULL` values, honest "No billing snapshot for this order yet" empty state, no create/edit affordance |
| `frontend/src/components/orders/order-detail.tsx` | Renders the section below Items **only** on the Staff/Admin order detail page |

- **Customer isolation:** the customer order page (`(customer)/customer/orders/[id]/page.tsx`) is a separate component and is untouched; the viewer mounts only in `OrderDetail` which is used exclusively by `/staff/orders/[id]` and `/admin/orders/[id]`. The backend independently enforces `403` for customers.
- No stateful GST/GSTIN rendering — NULL values display as "—" (honest pending state).
- Validation `npx tsc --noEmit` ✓, `next build` ✓, `next lint` ✓ (0 warnings/errors).

## 14. Safety Checklist

- [x] Additive migration only — verified in the SQL: creates the snapshot table + index + FK, nothing else.
- [x] `order_billing_snapshots` at **0 rows** post-migration and post-cleanup.
- [x] No `prisma db push`, no `migrate resolve`, no historical-migration edits, no data reset.
- [x] No snapshot auto-created for existing orders; **no backfill**; no trigger wired into order creation (documented, §17).
- [x] No GSTIN/PAN/business-name fabricated — GSTIN optional, B2B not assumed, missing data → `NULL`.
- [x] Place of supply resolved only from explicit billing state data, never inferred.
- [x] **No GST tax calculation and no invoice generation was implemented in Phase 5.5.** No CGST/SGST/IGST/CESS, no invoice numbers/templates/PDF, no credit notes/e-invoicing/IRN/QR.
- [x] Read-only HTTP surface: no `POST`/`PATCH`/`DELETE` snapshot route; CUSTOMER `403`, unauthenticated `401`.
- [x] Service immutable after create (no update/delete methods), idempotent, transactional, access-isolated (4 models only).
- [x] Live smoke closed the loop (create → read → change-live-profile → still frozen → idempotent → cascade cleanup).
- [x] Full backend suite **504 passing**; backend `npm run build` OK; frontend tsc/build/lint OK.

## 15. Files Added or Modified

**Backend — new:**
- `backend/prisma/migrations/20260925000000_add_order_billing_snapshot/migration.sql`
- `backend/src/order-billing-snapshot/order-billing-snapshot.module.ts`
- `backend/src/order-billing-snapshot/order-billing-snapshot.service.ts`
- `backend/src/order-billing-snapshot/order-billing-snapshot.controller.ts`
- `backend/src/order-billing-snapshot/order-billing-snapshot.service.spec.ts`
- `backend/src/order-billing-snapshot/order-billing-snapshot.controller.spec.ts`

**Backend — modified:**
- `backend/prisma/schema.prisma` (model + one relation line on `Order`)
- `backend/src/app.module.ts` (registered `OrderBillingSnapshotModule`)

**Frontend — new:**
- `frontend/src/types/order-billing-snapshot.ts`
- `frontend/src/services/order-billing-snapshot.service.ts`
- `frontend/src/hooks/use-order-billing-snapshot.ts`
- `frontend/src/components/orders/order-billing-snapshot.tsx`

**Frontend — modified:**
- `frontend/src/components/orders/order-detail.tsx` (staff/admin detail only)

**Backup (not to be committed):**
- `backend/backup-pre-business-profile-2026-09-22T09-26-20-615Z.sql`

## 16. Notes for the Next Phase — Recommended Snapshot Trigger

Phase 5.5 deliberately does **not** wire snapshot creation into order placement. The recommended design for the phase that activates it:

- **Trigger point:** create the snapshot **inside the same successful order-placement `$transaction`** (in `OrdersService.createFromCart`), immediately after the order row is inserted — at that moment the live seller + buyer + place-of-supply values are captured atomically with the order.
- Because `create(orderId)` is already idempotent and transactional, invoking it as part of that flow is safe against retries and races (P2002 → re-read winner).
- **Existing orders (currently 0):** a later backfill would require explicit operator-driven action and client-approved data, per the "never fabricate data" rule.
- **Re-creation caveat:** a snapshot created by an un-triggered service call before profiles existed is frozen with `NULL`s; the invoice phase must decide (with the client) whether and how such orders get re-snapshotted via a **new** additive mechanism — Phase 5.5 provides no update path by design.

## 17. Known Limitations / Constraints

- The snapshot records seller/buyer/place-of-supply **only** — medicine-level tax classification lives separately in `medicine_tax_classifications` (Phase 5.4). A future invoice phase must join the two.
- All `seller_*`/`buyer_*` values are `NULL` until real client data is entered into `BusinessProfile` / `CustomerBillingProfile` — this is the honest PENDING state, not a defect.
- Parent order status changes (e.g., cancel → active) do **not** recreate or alter a snapshot; the snapshot is purely informational for now.
- `place_of_supply_state_code` mirrors the buyer profile's billing state code; there is no validation that it is a valid Indian state code — data quality is deferred to the client-data phase.

## 18. Status

Phase 5.5 complete. Implemented behind the same additive-only, no-fabrication guarantees as Phases 5.2–5.4; verified by unit tests (504 passing backend, +24), live smoke, and post-migration data verification. **The next phase (invoice generation / tax calculation) must follow the additive-migration and no-fabricated-data rules, and should trigger snapshot creation at order placement per §16.**