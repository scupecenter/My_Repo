# Item 24: link acceptance tests to a contract line (stacked on #967, draft)

Spec note for PR #1624, extracted from the diff against its base branch (`build/g-2-acceptance-tests`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 24: link acceptance tests to a contract line (stacked on #967, draft)
- Base branch: `build/g-2-acceptance-tests`
- Size: 18 files changed, 147 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1585_acceptance_contract_line.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- contractFill (item 24) (`apps/api/test/acceptance-rules.test.ts`)
- fills an empty contractor from the linked contract line (`apps/api/test/acceptance-rules.test.ts`)
- never replaces a typed contractor, and does nothing without a link or a line (`apps/api/test/acceptance-rules.test.ts`)
- the acceptance section (1421): seeded off, checked, closed, saved on its own and put back (`apps/api/test/ui-features.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1585_acceptance_contract_line/migration.sql`
- `apps/api/src/acceptance/acceptance-rules.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/registersData.ts`
- `contracts/openapi.yaml`
- `db/sql/1585_acceptance_contract_line.sql`
Tests:
- `apps/api/test/acceptance-rules.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-acceptance-contract-line.md`
- `docs/reference/relations-map.md`
