# Table batch 43: register state and register links panels on StandardTable

Spec note for PR #1868, extracted from the diff against its base branch (`feat/table-batch-42`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 43: register state and register links panels on StandardTable
- Base branch: `feat/table-batch-42`
- Size: 14 files changed, 163 insertions(+), 72 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts, db
- Migration: 0996_card_mode_defaults.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- links.from
- links.field
- links.to
- links.state
- regstate.register
- regstate.hidden
- regstate.records
- regstate.enabled
- regstate.enabled_aria
- regstate.locked
- regstate.unlock_aria
- regstate.lock_aria
- regstate.reason
- common.loading
- errors.generic

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- ${file} ${key} (`apps/web/src/pages/tableBatch35.test.ts`)
- table batch 43 uses StandardTable (`apps/web/src/pages/tableBatch43.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/0996_card_mode_defaults.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/tableBatch35.test.ts`
- `apps/web/src/pages/tableBatch43.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-table-batch-43.md`
