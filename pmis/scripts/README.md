# scripts

| File | What it does |
|---|---|
| `trigger-inventory.mjs` | Prints the row triggers that are live on a table (default `register_records`) after all migrations, read from `apps/api/prisma/migrations` alone, no database needed. Usage: `node scripts/trigger-inventory.mjs [table] [--json]`. Triggers made by a loop with `format()` are not seen; the database test counts those. Described in `docs/ops/trigger-load.md` and used by `apps/api/test/trigger-budget.test.ts`. |
| `check-forward-ref.mjs` | React 19 readiness: scans `apps/web/src` for `forwardRef`, `defaultProps` and string refs and prints the files and the counts (`--json` for machine output). Report only by default; `--strict` fails on any `forwardRef` use. Run by the `forward-ref` CI job; the job flips to `--strict` once M5-13 has cleaned the pre-existing uses. See `docs/reference/package-upgrade-compatibility-matrix.md`. |
