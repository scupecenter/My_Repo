# scripts

| File | What it does |
|---|---|
| `trigger-inventory.mjs` | Prints the row triggers that are live on a table (default `register_records`) after all migrations, read from `apps/api/prisma/migrations` alone, no database needed. Usage: `node scripts/trigger-inventory.mjs [table] [--json]`. Triggers made by a loop with `format()` are not seen; the database test counts those. Described in `docs/ops/trigger-load.md` and used by `apps/api/test/trigger-budget.test.ts`. |
| `check-migration-collisions.mjs` | Finds open PRs whose migrations collide with main or with each other, by number AND by table/feature name: same number, same migration name under different numbers, same CREATE TABLE, or a shared ALTER target. A migration byte-identical to one already on main (merged history) is skipped. Needs git remote `origin` and an authenticated `gh`. Usage: `node scripts/check-migration-collisions.mjs [--pr N] [--free] [--json]`; exits 1 on a hard collision so CI can gate on it. |
