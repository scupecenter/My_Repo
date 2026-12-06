# feat(web): SL-11 selects to ChooserSelect, Settings batch 2 (11 selects), stacked on #1738

Spec note for PR #1742, extracted from the diff against its base branch (`feat/sl11-select-settings`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): SL-11 selects to ChooserSelect, Settings batch 2 (11 selects), stacked on #1738
- Base branch: `feat/sl11-select-settings`
- Size: 12 files changed, 65 insertions(+), 71 deletions(-)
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
- goals.metric
- goals.region
- goals.all_regions
- goals.period

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DuplicateRows.tsx`
- `apps/web/src/pages/settings/GoalsSettings.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/MailPolicy.tsx`
Tests:
- `apps/web/src/lib/selectMetric.test.ts`
- `apps/web/src/pages/dailyPlan.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch2.md`
- `docs/spec/ds12-field-empty-state.md`
- `docs/spec/sl11-select-to-chooser.md`
