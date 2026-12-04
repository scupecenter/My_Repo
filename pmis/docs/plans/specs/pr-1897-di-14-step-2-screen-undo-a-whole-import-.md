# DI-14 step 2 screen: undo a whole import batch from the batch screen

Spec note for PR #1897, extracted from the diff against its base branch (`feat/di14-undo-action`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DI-14 step 2 screen: undo a whole import batch from the batch screen
- Base branch: `feat/di14-undo-action`
- Size: 16 files changed, 371 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1853_import_undo_switch.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.import_undo_title
- ui.import_undo_note
- ui.import_undo_enabled

## Strings added (key names)
- en (21): undo, undo_title, undo_note, undo_plan_none, undo_plan_discard_staged, undo_plan_withdraw, undo_plan_restore, undo_plan_retire, undo_plan_skip_changed, undo_reason, undo_reason_hint, undo_run, undo_running, undo_result, undo_result_discarded, undo_left_title_one, undo_left_title_other, undo_close, import_undo_title, import_undo_note, import_undo_enabled
- ar (21): undo, undo_title, undo_note, undo_plan_none, undo_plan_discard_staged, undo_plan_withdraw, undo_plan_restore, undo_plan_retire, undo_plan_skip_changed, undo_reason, undo_reason_hint, undo_run, undo_running, undo_result, undo_result_discarded, undo_left_title_one, undo_left_title_other, undo_close, import_undo_title, import_undo_note, import_undo_enabled

## Tests added
- runs the undo and returns what was done and what was left (`apps/web/src/pages/importUndoAction.test.tsx`)
- RegisterBatch undo panel (DI-14 step 2) (`apps/web/src/pages/importUndoScreen.test.tsx`)
- shows the plan, asks the reason, runs the undo and lists the rows that were left (`apps/web/src/pages/importUndoScreen.test.tsx`)
- hides the Undo action when the Settings switch is off (`apps/web/src/pages/importUndoScreen.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1853_import_undo_switch/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1853_import_undo_switch.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/importUndoAction.test.tsx`
- `apps/web/src/pages/importUndoScreen.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-di14-undo-screen.md`
