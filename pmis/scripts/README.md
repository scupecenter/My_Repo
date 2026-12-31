# scripts

| File | What it does |
|---|---|
| `trigger-inventory.mjs` | Prints the row triggers that are live on a table (default `register_records`) after all migrations, read from `apps/api/prisma/migrations` alone, no database needed. Usage: `node scripts/trigger-inventory.mjs [table] [--json]`. Triggers made by a loop with `format()` are not seen; the database test counts those. Described in `docs/ops/trigger-load.md` and used by `apps/api/test/trigger-budget.test.ts`. |
| `check-forward-ref.mjs` | React 19 readiness: scans `apps/web/src` (`.ts`/`.tsx` files) for `forwardRef`, `defaultProps` and string refs and prints the files and the counts (`--json` for machine output). Report only by default; `--strict` fails on any `forwardRef` use. Run locally with `npm run check:forward-ref` from `apps/web`; there is no CI job for it yet (adding one needs a workflow-permission holder), and M5-13 flips it to `--strict` once the pre-existing uses are cleaned and the job is wired. See `docs/reference/package-upgrade-compatibility-matrix.md`. |
| `check-seed-only-direct-reads.mjs` | DOM-04: fails when API code reads/writes a table whose only RLS policy is `rls_seed_write` directly instead of through a SECURITY DEFINER door. Pre-existing accesses outside DOM-04 are in the script's BASELINE; any new one fails. Run with `npm run check:seed-only` from `apps/api`. |
