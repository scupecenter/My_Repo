# LI-8 follow-up: Yes / No / All as segmented controls

Spec note for PR #1029, extracted from the diff against its base branch (`feat/layout-switch`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LI-8 follow-up: Yes / No / All as segmented controls
- Base branch: `feat/layout-switch`
- Size: 16 files changed, 144 insertions(+), 112 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- sla_admin.col_pause
- sla_admin.all
- common.yes
- common.no
- sla_admin.keep

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- segmented choice: daily plan scope (${c.locale}) (`apps/web/e2e/segmented-choices.spec.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FilterBuilder.tsx`
- `apps/web/src/components/SiteAdminEdit.tsx`
- `apps/web/src/components/SitesBulkEdit.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/SlaRuleAdmin.tsx`
- `apps/web/src/pages/settings/studio/StudioLists.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/web/e2e/segmented-choices.spec.ts`
- `apps/web/src/pages/dailyPlan.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-segmented-choices.md`
- `docs/customer/README.md`
- `docs/customer/segmented-choices.md`
- `docs/reference/relations-map.md`
