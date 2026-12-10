# TA-8 follow-up (spec): Settings editor for the table default rules and a column catalogue

Spec note for PR #1428, extracted from the diff against its base branch (`spec/ta8-settings-default`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: TA-8 follow-up (spec): Settings editor for the table default rules and a column catalogue
- Base branch: `spec/ta8-settings-default`
- Size: 18 files changed, 247 insertions(+), 17 deletions(-)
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
- en (4): defaults_count, editor_table, editor_choose, editor_note
- ar (4): defaults_count, editor_table, editor_choose, editor_note

## Tests added
- table formatting editor in Settings (`apps/web/src/components/tableFormatEditor.test.tsx`)
- lists a table registered at module load, a recorded table and a register, and saves a default for the chosen one (`apps/web/src/components/tableFormatEditor.test.tsx`)
- the register columns come from the same function the register list uses (`apps/web/src/components/tableFormatEditor.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableFormatDefaults.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/useFormatRules.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/tableCatalogue.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/logs/FieldChanges.tsx`
- `apps/web/src/pages/logs/SystemLog.tsx`
Tests:
- `apps/web/src/components/tableFormatEditor.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-table-format-editor.md`
- `docs/specs/ta8-settings-editor-column-catalogue.md`
