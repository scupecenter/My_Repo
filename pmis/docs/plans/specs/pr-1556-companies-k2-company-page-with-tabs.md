# Companies K2: company page with tabs

Spec note for PR #1556, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec. The PMO
unification slice is described in
`../2026-12-19-pmo-unification-companies-contractors.md`.

## Summary
- Title: Companies K2: company page with tabs
- Base branch: `main`
- Size: 11 files changed
- Class: PMO register unification (decision 397, item 11) on the one
  companies/contractors register; the company-page code is already on `main`.
- Migration: 12631_pmo_unification_companies_contractors (+ byte-identical
  `pmis/db/sql` mirror, reservation row in
  `pmis/docs/reference/migration-reservations.md`)
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none (additive register rules/fields only, no new table)

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- `pmis/apps/api/test/pmo-unification-companies-contractors.test.ts`

## Files
Code:
- `pmis/apps/api/prisma/migrations/12631_pmo_unification_companies_contractors/migration.sql`
- `pmis/db/sql/12631_pmo_unification_companies_contractors.sql`
Tests:
- `pmis/apps/api/test/pmo-unification-companies-contractors.test.ts`
Docs and counts:
- `ARCHITECTURE.md` (snapshot counts)
- `pmis/docs/reference/migration-reservations.md` (12631 row)
- `pmis/tools/quality/structurizr/inventory.json` (structural counts)
- `pmis/docs/changelog-fragments/2026-12-01-company-page.md`
- `pmis/docs/changelog-fragments/2026-12-19-pmo-unification-companies-contractors.md`
- `pmis/docs/plans/2026-12-04-pr-1556-companies-k2-company-page-with-tabs.md`
- `pmis/docs/plans/2026-12-19-pmo-unification-companies-contractors.md`
- `pmis/docs/plans/specs/pr-1556-companies-k2-company-page-with-tabs.md`
