# Inventory Chunk 2 — Merge Guide

Everything in `backend/deliverables/inventory-chunk2/` is standalone code
written against an **assumed** Chunk 1 contract (see
`stock-movements.types.ts` for exactly what's assumed). None of it has
been merged into your real project or run against your real database —
do that locally using the steps below.

## 1. Schema

- Open `prisma-schema-additions.prisma`. Append the `StockMovementType`
  enum and `StockMovement` model into your real `backend/prisma/schema.prisma`.
- Add one line to your existing `InventoryBatch` model:
  ```prisma
  movements StockMovement[]
  ```
- Run locally:
  ```bash
  cd backend
  npx prisma validate
  npx prisma migrate dev --name add_stock_movements
  npx prisma generate
  ```
  This will generate the migration SQL itself — you likely won't need
  `migration.sql` directly, it's provided as a reference/fallback in case
  you want to review or hand-apply the SQL instead of using `migrate dev`.

## 2. Backend code

| File | Destination |
|---|---|
| `dto/stock-in.dto.ts` | `backend/src/inventory/dto/stock-in.dto.ts` |
| `dto/stock-out.dto.ts` | `backend/src/inventory/dto/stock-out.dto.ts` |
| `dto/adjust-stock.dto.ts` | `backend/src/inventory/dto/adjust-stock.dto.ts` |
| `dto/query-movements.dto.ts` | `backend/src/inventory/dto/query-movements.dto.ts` |
| `stock-movement-logic.ts` | `backend/src/inventory/stock-movement-logic.ts` |
| `stock-movements.service.ts` | `backend/src/inventory/stock-movements.service.ts` |
| `stock-movements.controller.ts` | `backend/src/inventory/stock-movements.controller.ts` |
| `stock-movements.types.ts` | **Delete after merging** — replace usages with your real `PrismaService` type (see step 3) |
| `test/stock-movements.service.spec.ts` | `backend/src/inventory/stock-movements.service.spec.ts` |
| `test/run-scenario.ts` | Not needed in your project — it was only for me to prove the logic here without a database. Safe to discard. |

## 3. Wire it into your existing `InventoryModule`

In your existing `inventory.module.ts`:

```ts
import { StockMovementsController } from "./stock-movements.controller";
import { StockMovementsService } from "./stock-movements.service";

@Module({
  controllers: [InventoryController, StockMovementsController], // add StockMovementsController
  providers: [InventoryService, StockMovementsService],         // add StockMovementsService
})
export class InventoryModule {}
```

In `stock-movements.service.ts`, replace the constructor parameter type:

```diff
- constructor(private readonly prisma: StockMovementPrismaClient) {}
+ constructor(private readonly prisma: PrismaService) {}
```

and delete the `import { StockMovementPrismaClient, ... } from "./stock-movements.types"`
line (import `StockMovementRecord`/`STOCK_MOVEMENT_TYPE` from wherever makes
sense once you have real generated Prisma types — or just use the
generated `StockMovement` type directly from `@prisma/client`). Once
`StockMovement` exists in your generated client, `PrismaService` already
satisfies everything `stock-movements.service.ts` needs — no other logic
changes required.

## 4. Check your existing `PATCH /inventory/:id`

The task calls this out specifically: if your current `UpdateInventoryDto`
allows `quantity` as a directly-settable field, that lets someone bypass
the movement history entirely (a quantity change with no audit trail).
I don't have that file in this workspace to edit it myself. Recommended
fix locally: remove `quantity` from `UpdateInventoryDto`, so the only way
to change stock is `stock-in` / `stock-out` / `adjust`. Prices, expiry,
threshold, supplier — leave those on `PATCH` as-is.

## 5. Frontend

These were written directly against your real, existing frontend
(`api-client.ts`, `data-table.tsx` already existed here and were reused,
not reinvented) — already at their real destination in this workspace,
no path changes needed:

- `frontend/src/types/stock-movement.ts`
- `frontend/src/services/stock-movements.service.ts`
- `frontend/src/hooks/use-stock-movements.ts`
- `frontend/src/components/inventory/stock-movement-actions.tsx`
- `frontend/src/components/inventory/movement-history.tsx`

Drop `<StockMovementActions inventoryBatchId={batch.id} currentQuantity={batch.quantity} />`
and `<MovementHistory inventoryBatchId={batch.id} />` into your real Chunk 1
inventory detail panel/drawer. `app/dashboard/inventory/page.tsx` was
**not** touched — it's still your Chunk 1 page (or the original
placeholder, if Chunk 1's page isn't in this workspace either).

One thing to check locally: `useInvalidateAfterMovement` in
`use-stock-movements.ts` invalidates the React Query key
`["inventory", inventoryBatchId]` after a successful movement, so your
batch's displayed quantity refreshes. If your real Chunk 1 hook uses a
different query key, update that one line to match.

## 6. Validate locally

```bash
cd backend
npx prisma validate
npx prisma generate
npx tsc --noEmit --pretty false
npm run build
npx jest stock-movements.service.spec.ts   # runs the scenario for real, against your real generated types

cd ../frontend
npx tsc --noEmit --pretty false
```

## What was actually verified in this workspace vs. not

**Actually executed here** (no framework/DB dependency): the pure
quantity math in `stock-movement-logic.ts`, run via `ts-node` against the
exact scenario from the task (100 → +50 → 150 → -30 → 120 → -200 rejected,
stays 120 → adjust to 80). All assertions passed — see the transcript in
my response.

**Type-checked here, not executed**: `stock-movements.service.ts`,
`stock-movements.controller.ts`, the DTOs, and the Jest spec — checked
with `tsc` using minimal stand-in types (`stock-movements.types.ts`)
since `@nestjs/*` and `@prisma/client` aren't installed in this
workspace. The Jest spec exercises the exact same scenario at the
service layer (with NestJS exception types and the transaction wrapper)
but has not been run — you'll get that confirmation from
`npx jest stock-movements.service.spec.ts` locally.

**Not touched at all**: your real database, your real schema.prisma,
the 253,973 medicine records, the existing InventoryBatch data.
