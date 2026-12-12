# DS-9 Filter field and LI-5 applied-filter pills

Spec note for PR #1139, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-9 Filter field and LI-5 applied-filter pills
- Base branch: `main`
- Size: 8 files changed, 238 insertions(+), 70 deletions(-)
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
- en (8): filters, more, fewer, close, applied_one, applied_other, remove, clear_all
- ar (12): filters, more, fewer, close, applied_zero, applied_one, applied_two, applied_few, applied_many, applied_other, remove, clear_all

## Tests added
- Filter field (DS-9) and applied-filter pills (LI-5) (`apps/web/src/components/filterField.test.tsx`)
- puts the label above the control and keeps More fields in the page (`apps/web/src/components/filterField.test.tsx`)
- shows nothing without filters; with filters, the count, a remove per pill and Clear all (`apps/web/src/components/filterField.test.tsx`)
- the dashboard shows a pill for an applied filter and removes it (`apps/web/src/components/filterField.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/FilterField.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Dashboard.tsx`
Tests:
- `apps/web/src/components/filterField.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-ds9-filter-field.md`
