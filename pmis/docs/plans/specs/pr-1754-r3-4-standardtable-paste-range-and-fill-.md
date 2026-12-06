# R3-4: StandardTable paste range and fill down

Spec note for PR #1754, extracted from the diff against its base branch (`feat/table-batch-18`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-4: StandardTable paste range and fill down
- Base branch: `feat/table-batch-18`
- Size: 19 files changed, 637 insertions(+), 23 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- /settings/paste-limit

## Schema models added
- none

## Settings keys referenced
- wh.yes
- wh.no

## Strings added (key names)
- en (14): title, title_fill, summary, too_many, ok, apply, saving, err_read_only, err_bad_number, err_bad_date, err_bad_list, err_bad_boolean, note, max_cells
- ar (14): title, title_fill, summary, too_many, ok, apply, saving, err_read_only, err_bad_number, err_bad_date, err_bad_list, err_bad_boolean, note, max_cells

## Tests added
- RegisterGrid paste (R3-4) (`apps/web/src/components/RegisterGrid.test.tsx`)
- a copied range pasted into an open cell editor is previewed, then saved cell by cell (`apps/web/src/components/RegisterGrid.test.tsx`)
- StandardTable paste and fill down (R3-4) (`apps/web/src/components/StandardTable.paste.test.tsx`)
- previews a pasted range, writes only after Apply, and refuses a bad number (`apps/web/src/components/StandardTable.paste.test.tsx`)
- one pasted value goes to the control as usual, a cell that cannot be edited is not written (`apps/web/src/components/StandardTable.paste.test.tsx`)
- Ctrl+D fills the cell from the row above after a preview (`apps/web/src/components/StandardTable.paste.test.tsx`)
- a multi-select column reads a comma list through its own check and refuses an unknown value (`apps/web/src/components/StandardTable.paste.test.tsx`)
- table paste (`apps/web/src/lib/tablePaste.test.ts`)
- parses a spreadsheet range, with quoted cells and CRLF (`apps/web/src/lib/tablePaste.test.ts`)
- checks each text against the editor of its cell (`apps/web/src/lib/tablePaste.test.ts`)
- plans a paste from a start cell, drops cells outside the table and skips unchanged ones (`apps/web/src/lib/tablePaste.test.ts`)
- fills down the first cell of a range (`apps/web/src/lib/tablePaste.test.ts`)

## Files
Code:
- `apps/web/src/api/pasteLimit.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/useStandardPaste.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/tablePaste.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/CompanyDocumentTypes.tsx`
- `apps/web/src/pages/settings/TaskSourceRules.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/RegisterGrid.test.tsx`
- `apps/web/src/components/StandardTable.paste.test.tsx`
- `apps/web/src/lib/tablePaste.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-standard-table-paste.md`
