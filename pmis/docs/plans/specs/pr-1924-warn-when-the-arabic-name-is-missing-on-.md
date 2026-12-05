# Warn when the Arabic name is missing on the register column screens (G2)

Spec note for PR #1924, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Warn when the Arabic name is missing on the register column screens (G2)
- Base branch: `main`
- Size: 9 files changed, 46 insertions(+), 3 deletions(-)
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
- regcols.ar_missing

## Strings added (key names)
- en (1): ar_missing
- ar (1): ar_missing

## Tests added
- missing Arabic name warning (`apps/web/src/pages/arMissingWarning.test.tsx`)
- shows under the column dialog until the Arabic name is typed (`apps/web/src/pages/arMissingWarning.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/arMissingWarning.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ar-name-missing-warning.md`
