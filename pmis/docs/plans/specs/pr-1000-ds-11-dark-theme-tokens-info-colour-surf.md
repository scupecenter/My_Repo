# DS-11: dark theme tokens (info colour, surface levels, panel edge)

Spec note for PR #1000, extracted from the diff against its base branch (`feat/ds4-stage2b`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-11: dark theme tokens (info colour, surface levels, panel edge)
- Base branch: `feat/ds4-stage2b`
- Size: 28 files changed, 80 insertions(+), 30 deletions(-)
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
- DS-11: the info colour reads at 7:1 on its fill, the four surface levels step apart, floating panels have a stronger edge than a card (`apps/web/src/styles/contrast.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/LabelPicker.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/PeopleAdmin.tsx`
- `apps/web/src/components/RecordTools.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/RowActions.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/TableStandard.tsx`
- `apps/web/src/components/UnifiedFilter.tsx`
- `apps/web/src/components/ui/Chooser.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Matrix.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/settings/SettingsSearch.tsx`
- `apps/web/src/styles/index.css`
- `apps/web/src/styles/tokens.css`
- `apps/web/tailwind.config.js`
- `design/tokens.css`
Tests:
- `apps/web/src/styles/contrast.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-ds11-dark-tokens.md`
