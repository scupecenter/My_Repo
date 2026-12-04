# feat(web): ChooserSelect, select metric and first Settings batch (SL-11 selects), stacked on #924

Spec note for PR #1738, extracted from the diff against its base branch (`feat/ds4-stage2b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): ChooserSelect, select metric and first Settings batch (SL-11 selects), stacked on #924
- Base branch: `feat/ds4-stage2b`
- Size: 10 files changed, 119 insertions(+), 14 deletions(-)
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
- pm.register
- pm.unit
- pm.field

## Strings added (key names)
- en (2): choose, no_match
- ar (2): choose, no_match

## Tests added
- ChooserSelect (SL-11) (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- shows the chosen label and reports a picked value (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- filters by typing and renders read-only when disabled (`apps/web/src/components/ui/chooserSelect.test.tsx`)
- SL-11: native selects in Settings screens (the number only goes down) (`apps/web/src/lib/selectMetric.test.ts`)
- has no more hand-written <select> than the baseline (`apps/web/src/lib/selectMetric.test.ts`)

## Files
Code:
- `apps/web/src/components/ui/ChooserSelect.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/PmSchedulesSettings.tsx`
Tests:
- `apps/web/src/components/ui/chooserSelect.test.tsx`
- `apps/web/src/lib/selectMetric.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch1.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
