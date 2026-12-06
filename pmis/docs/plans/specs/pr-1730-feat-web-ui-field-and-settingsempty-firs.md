# feat(web): ui Field and SettingsEmpty, first uses in Settings (DS-12), stacked on #924

Spec note for PR #1730, extracted from the diff against its base branch (`feat/ds4-stage2b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): ui Field and SettingsEmpty, first uses in Settings (DS-12), stacked on #924
- Base branch: `feat/ds4-stage2b`
- Size: 9 files changed, 130 insertions(+), 5 deletions(-)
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
- DS-12 Field (`apps/web/src/components/ui/field.test.tsx`)
- links the label, the hint and the error to the control (`apps/web/src/components/ui/field.test.tsx`)
- keeps the id and the description the control already has, and adds nothing without hint, error or required (`apps/web/src/components/ui/field.test.tsx`)
- DS-12 SettingsEmpty (`apps/web/src/components/ui/field.test.tsx`)
- shows the title, the hint and the one action (`apps/web/src/components/ui/field.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ui/Field.tsx`
- `apps/web/src/components/ui/SettingsEmpty.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/pages/settings/ConfigChanges.tsx`
- `apps/web/src/pages/settings/ForecastWindow.tsx`
Tests:
- `apps/web/src/components/ui/field.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-field-empty-state.md`
- `docs/spec/ds12-field-empty-state.md`
