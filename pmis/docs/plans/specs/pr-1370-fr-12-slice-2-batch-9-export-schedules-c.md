# FR-12 slice 2 batch 9: export schedules, custom registers and task source rules on the shared table

Spec note for PR #1370, extracted from the diff against its base branch (`feat/fr12-tablekit-8`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 9: export schedules, custom registers and task source rules on the shared table
- Base branch: `feat/fr12-tablekit-8`
- Size: 8 files changed, 168 insertions(+), 71 deletions(-)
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
- custreg.col_name
- custreg.col_key
- custreg.col_status
- custreg.s_hidden
- custreg.s_enabled
- custreg.s_draft
- custreg.col_columns
- custreg.col_records
- custreg.col_actions
- custreg.columns
- custreg.rename
- custreg.enable_needs
- custreg.enable
- custreg.hide
- custreg.show
- common.loading
- custreg.empty
- common.edit
- common.remove
- common.yes
- common.no
- tstd.empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Settings screens on the shared table, batch 9 (`apps/web/src/pages/settings/settingsTable9.test.tsx`)
- lists the export schedules as table rows (`apps/web/src/pages/settings/settingsTable9.test.tsx`)
- lists the task source rules as table rows (`apps/web/src/pages/settings/settingsTable9.test.tsx`)
- shows the custom registers empty state on the shared table (`apps/web/src/pages/settings/settingsTable9.test.tsx`)

## Files
Code:
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/TaskSourceRules.tsx`
Tests:
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/settings/settingsTable9.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-batch-9.md`
