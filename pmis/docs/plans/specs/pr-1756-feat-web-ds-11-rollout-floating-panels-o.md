# feat(web): DS-11 rollout, floating panels on the dark-mode aware shadow, stacked on #1000

Spec note for PR #1756, extracted from the diff against its base branch (`feat/ds11-dark-tokens`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): DS-11 rollout, floating panels on the dark-mode aware shadow, stacked on #1000
- Base branch: `feat/ds11-dark-tokens`
- Size: 20 files changed, 57 insertions(+), 17 deletions(-)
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
- dhs.change_days
- dhs.change_days_note
- tstd.display_rangeedit
- sla.pending_confirmation
- studio.add_new
- studio.columns.row_actions

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- DS-11: floating panels use the dark-mode aware shadow (`apps/web/src/lib/popPanels.test.ts`)
- has no raw shadow-lg or shadow-xl in components and pages (`apps/web/src/lib/popPanels.test.ts`)
- lists the panels that were moved to the token (`apps/web/src/lib/popPanels.test.ts`)

## Files
Code:
- `apps/web/src/components/DrawerFrame.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/PeopleAdmin.tsx`
- `apps/web/src/components/ResetResultDialog.tsx`
- `apps/web/src/components/RowActions.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/TemplateExportMenu.tsx`
- `apps/web/src/components/logs/FieldHistory.tsx`
- `apps/web/src/pages/settings/DataHubSettings.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `apps/web/src/pages/settings/SlaRules.tsx`
- `apps/web/src/pages/settings/studio/Studio.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
- `apps/web/src/pages/settings/studio/StudioPending.tsx`
Tests:
- `apps/web/src/lib/popPanels.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-04-pr1756-ds-11.md`
- `docs/spec/ds11-dark-rollout.md`
