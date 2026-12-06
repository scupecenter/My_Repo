# test(acceptance): gate_eval gate hold for #967 (tests only)

Spec note for PR #1641, extracted from the diff against its base branch (`build/g-2-acceptance-tests`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: test(acceptance): gate_eval gate hold for #967 (tests only)
- Base branch: `build/g-2-acceptance-tests`
- Size: 7 files changed, 70 insertions(+), 31 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web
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
- migration 1421: gate_eval holds a named gate until an approved Pass exists; off by default; released by an approved Pass (`apps/api/test/acceptance-tests.test.ts`)
- the acceptance section (1421): seeded off, checked, closed, saved on its own and put back (`apps/api/test/ui-features.test.ts`)

## Files
Code:
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/mocks/registersData.ts`
Tests:
- `apps/api/test/acceptance-tests.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/ui-features.test.ts`
Docs:
- `docs/reference/relations-map.md`
