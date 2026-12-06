# SL-11 batch 4: access guide, log filters, site admin edit, snag type, ten native selects to ChooserSelect (draft)

Spec note for PR #1783, extracted from the diff against its base branch (`feat/sl11-b3-assign-invite`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 4: access guide, log filters, site admin edit, snag type, ten native selects to ChooserSelect (draft)
- Base branch: `feat/sl11-b3-assign-invite`
- Size: 14 files changed, 66 insertions(+), 43 deletions(-)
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
- `apps/web/src/components/AccessGuide.tsx`
- `apps/web/src/components/SiteAdminEdit.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/logs/LogFilters.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/lib/selectMetric.test.ts`
- `apps/web/src/pages/accessGuide.test.tsx`
- `apps/web/src/pages/docsRegistersSnags.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/test/chooser.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch6.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
