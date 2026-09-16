# Migration History Reconstruction — 2026-09-13

## What happened

This database's migration history was rebuilt in an earlier working session
(the "Agency-Manager-Pro" tooling period): 7 migrations were applied to
PostgreSQL and recorded in `_prisma_migrations`, but their SQL files were
never committed to this repository. The local `prisma/migrations/` folder
therefore held only 3 files, two of which diverged from the SQL actually
applied to the database.

Forensic audit (read-only, 2026-09-13) established:

- All 7 DB-recorded migrations are `finished`, none rolled back or failed.
- The database is the authoritative state (data intact: 7,648
  manufacturers, 253,973 medicines).
- The two shared-name checksum mismatches are **real content differences**,
  not line-ending artifacts. The DB-applied `add_medicine_catalog` did NOT
  create the trgm indexes the local file contains (extension exists, indexes
  do not).
- The local-only `20260812000000_add_auth_foundation` is semantically
  identical to the DB-authoritative `20260814035602_add_auth_foundation`,
  but having both names present makes Prisma try to apply the local one —
  which would fail (objects already exist).

## What was restored (this reconciliation)

Five DB-only migrations were reconstructed into `prisma/migrations/` from
live database state and project deliverables. **None are byte-exact
history** — the original SQL bytes are provably unrecoverable (never
committed anywhere; sibling-worktree copies are explicit placeholder
stubs). They are faithful semantic reconstructions:

| Migration | Confidence | Basis |
|---|---|---|
| 20260807164545_init | HIGH | app_meta DDL proven by live schema; pg_trgm creation inferred (installed 08-07, not created by the catalog migration's DB variant) |
| 20260811000000_add_inventory | HIGH | matches `backend/deliverables/inventory-chunk2/migration.sql`; live constraints/indexes verified identical |
| 20260811120000_add_stock_movements | HIGH | same deliverable; live enum/table/indexes verified |
| 20260814035602_add_auth_foundation | HIGH | semantically identical to archived local sibling |
| 20260822000000_add_import_tracking_columns | HIGH | columns/FK/index proven by live schema |

## Checksum policy

The DB-recorded checksums for `20260806000000_add_medicine_catalog` and
`20260808000000_add_composition_structure` do not match the local files,
and none of the reconstructed files can match their DB checksums either.
This is **expected and accepted**. The files here must NOT be rewritten to
chase checksums — `_prisma_migrations` is append-only history and was not
modified by this reconciliation. `prisma migrate status` may report drift
warnings for these entries; they are cosmetic at runtime. Do not run
`migrate resolve` to silence them without understanding the consequence
(it would rewrite recorded checksums — none were touched here).

## Auth migration duplicate

The superseded local-only `20260812000000_add_auth_foundation` was MOVED
(not deleted) to `prisma/migrations-archive/20260812000000_add_auth_foundation/`
so the historical SQL is preserved while keeping it out of Prisma's
migration scan path. The DB-authoritative `20260814035602` file now
represents auth locally.

## New work

`20260913000000_add_shop_medicines` is the first genuinely new migration
after reconciliation. It was applied with `prisma migrate deploy` after
preflight confirmed it was the ONLY pending migration.
