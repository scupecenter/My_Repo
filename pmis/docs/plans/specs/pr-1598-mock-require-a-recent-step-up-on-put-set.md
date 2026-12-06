# Mock: require a recent step-up on PUT /settings/ui-features

Spec note for PR #1598, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Mock: require a recent step-up on PUT /settings/ui-features
- Base branch: `main`
- Size: 9 files changed, 55 insertions(+)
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
- `apps/web/src/mocks/handlers.settings.ts`
Tests:
- `apps/web/src/pages/calendarFeedSettings.test.tsx`
- `apps/web/src/pages/derivedDatesSettings.test.tsx`
- `apps/web/src/pages/field.test.tsx`
- `apps/web/src/pages/interfaceSettings.test.tsx`
- `apps/web/src/pages/myDayStrip.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-mock-ui-features-step-up.md`
