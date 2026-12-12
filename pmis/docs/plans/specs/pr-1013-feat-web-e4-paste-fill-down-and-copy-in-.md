# feat(web): E4 paste, fill down and copy in the wide table

Spec note for PR #1013, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): E4 paste, fill down and copy in the wide table
- Base branch: `main`
- Size: 22 files changed, 461 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3810_paste_cap_display.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- tstd.display_pastemax

## Strings added (key names)
- en (14): display_pastemax, title, title_fill, summary, too_many, ok, apply, saving, err_read_only, err_bad_number, err_bad_date, err_bad_list, err_bad_boolean, err_rule
- ar (14): display_pastemax, title, title_fill, summary, too_many, ok, apply, saving, err_read_only, err_bad_number, err_bad_date, err_bad_list, err_bad_boolean, err_rule

## Tests added
- E4: pastemax is optional in a PUT (an older client), reads as 500 when missing, and must be a whole number from 10 to 5000 (`apps/api/test/w8-table-display.test.ts`)
- R3-4: writes nothing when a paste or fill down is bigger than the pastemax cap (`apps/web/src/components/SiteMasterGrid.test.tsx`)
- WideTable paste and fill (E4) (`apps/web/src/components/WideTable.paste.test.tsx`)
- previews a pasted range, flags a bad cell and saves only the good ones through onSave (`apps/web/src/components/WideTable.paste.test.tsx`)
- writes nothing when the preview is cancelled (`apps/web/src/components/WideTable.paste.test.tsx`)
- stops at a refused save and says which cell (`apps/web/src/components/WideTable.paste.test.tsx`)
- table paste (`apps/web/src/lib/tablePaste.test.ts`)
- parses a spreadsheet range, with quoted cells and CRLF (`apps/web/src/lib/tablePaste.test.ts`)
- checks each text against the editor of its cell (`apps/web/src/lib/tablePaste.test.ts`)
- plans a paste from a start cell, drops cells outside the table and skips unchanged ones (`apps/web/src/lib/tablePaste.test.ts`)
- FR-16: the screen rule (check) marks a cell with its reason in a paste and in a fill down, and never writes it (`apps/web/src/lib/tablePaste.test.ts`)
- fills down the first cell of a range (`apps/web/src/lib/tablePaste.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3810_paste_cap_display/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/WideTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/tablePaste.ts`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3810_paste_cap_display.sql`
Tests:
- `apps/api/test/w8-table-display.test.ts`
- `apps/web/src/components/SiteMasterGrid.test.tsx`
- `apps/web/src/components/WideTable.paste.test.tsx`
- `apps/web/src/lib/tablePaste.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-e4-range-edit.md`
- `docs/changelog-fragments/2026-12-02-e4-paste-cap-validate.md`
