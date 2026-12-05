# Generic names in mocks and test fixtures (m113)

Spec note for PR #1148, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Generic names in mocks and test fixtures (m113)
- Base branch: `main`
- Size: 13 files changed, 35 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/mocks/handlers.dailyPlan.ts`
- `apps/web/src/mocks/handlers.registerRules.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/mocks/registersData.ts`
- `apps/web/src/mocks/sites.ts`
Tests:
- `apps/web/src/lib/findReplace.test.ts`
- `apps/web/src/lib/siteBulkEdit.test.ts`
- `apps/web/src/pages/siteBulkEdit.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-generic-fixture-names.md`
- `docs/ops/generic-fixture-names.md`
