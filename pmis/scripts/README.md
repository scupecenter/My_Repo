# scripts

| File | What it does |
|---|---|
| `trigger-inventory.mjs` | Prints the row triggers that are live on a table (default `register_records`) after all migrations, read from `apps/api/prisma/migrations` alone, no database needed. Usage: `node scripts/trigger-inventory.mjs [table] [--json]`. Triggers made by a loop with `format()` are not seen; the database test counts those. Described in `docs/ops/trigger-load.md` and used by `apps/api/test/trigger-budget.test.ts`. |
