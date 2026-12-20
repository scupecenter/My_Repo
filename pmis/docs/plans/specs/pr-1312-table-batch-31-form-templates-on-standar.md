# Table batch 31: form templates on StandardTable

Spec note for PR #1312, extracted from the diff against its base branch (`feat/table-batch-30`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 31: form templates on StandardTable
- Base branch: `feat/table-batch-30`
- Size: 7 files changed, 145 insertions(+), 25 deletions(-)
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
- lib.col_code
- lib.col_name
- ft.placeholders
- ft.unknown
- lib.col_version
- lib.col_doc
- lib.col_trigger
- lib.col_numbering
- lib.col_updated
- ft.title
- ft.note
- ft.none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 31 uses StandardTable (`apps/web/src/pages/tableBatch31.test.ts`)

## Files
Code:
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/settings/FormTemplates.tsx`
Tests:
- `apps/web/src/pages/tableBatch31.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-31.md`
- `docs/plans/2026-11-30-table-batch-31.md`
- `docs/plans/2026-12-04-pr-1312-table-batch-31-form-templates-on-standar.md`
- `docs/plans/specs/pr-1312-table-batch-31-form-templates-on-standar.md`
