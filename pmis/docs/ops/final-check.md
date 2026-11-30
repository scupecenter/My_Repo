# Final check of the links (read only, no migration, no contract change)

Two parts, both read only. Nothing in the data changes.

- **Script `tools/final-check.mjs`.** Run once at the end against the live database: `DATABASE_URL=... node tools/final-check.mjs` (add `--strict` to exit 1 on a FAIL, `--json` for JSON). The session is read only. Checks: (1) orphan links, (2) text fields that look like links (`*_id`) but are not declared as links, (3) registers without any link, (4) on/off consistency (check on save ON with broken records is FAIL; OFF with no broken record, or a switched-off link that still holds values, is REVIEW), (5) the visibility guard `tools/check-register-visibility.mjs`, when it is in the tree (otherwise SKIPPED).
- **Page Settings > Registers > Final check (System Admin).** Live counts from the existing link health and link catalogue endpoints: broken links, links ON with broken records, links that can be switched on, registers without a link. It points to the script for the full report.
- **Not decided here.** What to do with each finding (declare a link, fix a record, switch a check on) is a separate step for the owner.

## CI
`apps/api/test/final-check-sql.test.ts` runs every query of the script on the seeded PostgreSQL of the existing API test job (no new workflow) and feeds the result to the report builder, so a column or table change that breaks the script fails the build.
