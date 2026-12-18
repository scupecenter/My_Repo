# SL-11 batch 5: register Layout panel and column lock, nine native selects to ChooserSelect (draft)

Spec note for PR #1887, extracted from the diff against its base branch (`feat/sl11-b4-logs-access`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 5: register Layout panel and column lock, nine native selects to ChooserSelect (draft)
- Base branch: `feat/sl11-b4-logs-access`
- Size: 13 files changed, 98 insertions(+), 75 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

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
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/lib/selectMetric.test.ts`
- `apps/web/src/pages/registerCalendar.test.tsx`
- `apps/web/src/pages/registerChart.test.tsx`
- `apps/web/src/pages/registerLayouts.test.tsx`
- `apps/web/src/pages/registerLocks.test.tsx`
- `apps/web/src/pages/registerPivot.test.tsx`
- `apps/web/src/test/chooser.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-b5-register.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
