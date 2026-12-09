# SL-11 batch 2: components, ten native selects to ChooserSelect (draft)

Spec note for PR #1743, extracted from the diff against its base branch (`feat/sl11-select-settings`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 2: components, ten native selects to ChooserSelect (draft)
- Base branch: `feat/sl11-select-settings`
- Size: 21 files changed, 110 insertions(+), 61 deletions(-)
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
- SL-11: native selects in components and pages (the numbers only go down) (`apps/web/src/lib/selectMetric.test.ts`)
- components has no more hand-written <select> than the baseline (`apps/web/src/lib/selectMetric.test.ts`)
- pages outside settings has no more hand-written <select> than the baseline (`apps/web/src/lib/selectMetric.test.ts`)

## Files
Code:
- `apps/web/src/components/AdminTaskOverride.tsx`
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/CompanyOnboarding.tsx`
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/DelayPeriods.tsx`
- `apps/web/src/components/EntityLocks.tsx`
- `apps/web/src/components/RecordTemplateBar.tsx`
- `apps/web/src/components/SiteIdentity.tsx`
- `apps/web/src/components/SitesBulkEdit.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/lib/selectMetric.test.ts`
- `apps/web/src/pages/dailyPlanLocks.test.tsx`
- `apps/web/src/pages/dashboardP2.test.tsx`
- `apps/web/src/pages/entityLocks.test.tsx`
- `apps/web/src/pages/siteBulkEdit.test.tsx`
- `apps/web/src/pages/siteIdentity.test.tsx`
- `apps/web/src/test/chooser.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch3.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
