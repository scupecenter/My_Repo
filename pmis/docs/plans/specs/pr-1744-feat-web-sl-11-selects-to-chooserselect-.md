# feat(web): SL-11 selects to ChooserSelect, Settings batch 3 (8 selects), stacked on #1742

Spec note for PR #1744, extracted from the diff against its base branch (`feat/sl11-select-settings-2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): SL-11 selects to ChooserSelect, Settings batch 3 (8 selects), stacked on #1742
- Base branch: `feat/sl11-select-settings-2`
- Size: 11 files changed, 61 insertions(+), 40 deletions(-)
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
- sv.kind
- holder.role
- holder.group

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/MatrixSimulate.tsx`
- `apps/web/src/pages/settings/StaffVisibility.tsx`
Tests:
- `apps/web/src/lib/selectMetric.test.ts`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/matrixSimulate.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch4.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
