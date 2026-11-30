# Spec: final check of the links (FINAL-CHECK)

Stacked on the link health page (R3-27 / LH-12) and on link health (L3).

## Goal
At the end of the build, one read only report that says whether the links between registers are consistent.

## Design
- `tools/final-check.mjs`: five checks, `--strict`, `--json`, read only session (`default_transaction_read_only`), uses `register_link_orphans()`, `register_links`, `register_fields`, `register_definitions`. The report builder is a pure function with tests.
- Settings > Registers > Final check: live counts from existing endpoints. No new route, right or table.

## Not in scope
No data change, no switching a check on, no visibility change. The guard baseline is read from #1151 when that is merged; until then the check is SKIPPED.

## Tests
`finalCheckScript.test.ts` (report logic), `apps/api/test/final-check-sql.test.ts` (the SQL on the CI database), `FinalCheckPanel.test.tsx`, i18n key tests.
