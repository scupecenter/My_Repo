# Plan: behaviour tests for the merged security fixes #147-#149 and #164

Owner/parent assignment 2026-12-03. No migration; contract line 0.15.4637 only.

## Steps
1. Batch counts region (#147/#148/#149): new suite `import-batch-counts-region.test.ts`. Upload through the real API, one row cloned into another region by superuser SQL, then per-caller count assertions (entry role, System Admin, paged list, out-of-region team, unknown batch id). Advisory lock 770101 as in the templates-import suites.
2. Stop work on a historically opened gate (#164): one more case in `historical-gates-dates.test.ts` (same TEST_DATABASE_URL_HGD database so hgd_catch_up stays coherent): stop work before the load holds G5 without an override; lifting opens it at the next catch-up; a new stop work blocks even the opened gate.
3. #130 is a CI workflow: noted as not testable, no test added.
4. Docs: this plan, the spec, a customer note on the import batches list, the relations map, an Arabic changelog fragment, contract line 0.15.4637. No CHANGELOG.md edit.

## Checks
- Local: TypeScript transpile of both test files is clean. The API suites need a database, so CI is the gate.
