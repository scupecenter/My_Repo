# Rebuild: grid Excel features base (c3) on main

Spec note for PR #1841, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: grid Excel features base (c3) on main
- Base branch: `main`
- Size: 66 files changed, 2960 insertions(+), 121 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1373_grid_menus.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:key/records/totals (`apps/api/src/registers/registers.controller.ts`)
- GET /:key/columns/:col/values (`apps/api/src/registers/registers.controller.ts`)

## Contract paths added
- /registers/{register_key}/columns/{col}/values
- /registers/{register_key}/records/totals

## Schema models added
- none

## Settings keys referenced
- common.loading
- ui.gm_title
- ui.gm_note
- ui.gm_sort
- ui.gm_filter
- ui.gm_totals
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (31): sort_asc_col, sort_desc_col, sort_then_asc, sort_then_desc, sort_clear, checklist_filter, checklist_search, checklist_blanks, checklist_apply, checklist_clear, checklist_more, checklist_none, totals_row, totals_tip, range_cells, range_copy, range_copy_tip, range_fill, range_fill_tip, range_done, op_scale, op_databar, scale_low, scale_high, display_totals
- ar (31): sort_asc_col, sort_desc_col, sort_then_asc, sort_then_desc, sort_clear, checklist_filter, checklist_search, checklist_blanks, checklist_apply, checklist_clear, checklist_more, checklist_none, totals_row, totals_tip, range_cells, range_copy, range_copy_tip, range_fill, range_fill_tip, range_done, op_scale, op_databar, scale_low, scale_high, display_totals

## Tests added
- register column values (0.15.1374) (`apps/api/test/register-column-values.test.ts`)
- lists the distinct values by count, top 50 with the more flag (`apps/api/test/register-column-values.test.ts`)
- reports the blanks as a null value (`apps/api/test/register-column-values.test.ts`)
- respects the list filters (`apps/api/test/register-column-values.test.ts`)
- refuses a column outside the whitelist (`apps/api/test/register-column-values.test.ts`)
- a region-limited caller sees only the values of the rows they may read (`apps/api/test/register-column-values.test.ts`)
- register record totals (0.15.1376) (`apps/api/test/register-record-totals.test.ts`)
- sums, averages and counts the numeric cells over the filtered rows (`apps/api/test/register-record-totals.test.ts`)
- respects the list filters (`apps/api/test/register-record-totals.test.ts`)
- refuses a text field, an unknown code and a missing cols (`apps/api/test/register-record-totals.test.ts`)
- a region-limited caller totals only the rows they may read (`apps/api/test/register-record-totals.test.ts`)
- register records multi-column sort (0.15.1373) (`apps/api/test/register-records-sort.test.ts`)
- sorts a text field ascending with blanks last (`apps/api/test/register-records-sort.test.ts`)
- sorts a number field numerically, descending (`apps/api/test/register-records-sort.test.ts`)
- applies the keys in order and breaks ties by the fixed order (`apps/api/test/register-records-sort.test.ts`)
- refuses a column outside the whitelist, a fifth key and a bad direction (`apps/api/test/register-records-sort.test.ts`)
- sorts the system column created_at and pages with an offset cursor (`apps/api/test/register-records-sort.test.ts`)
- columns.rules validation (0.15.1380, grid Excel b4) (`apps/api/test/view-format-rules-schema.test.ts`)
- accepts the scale and databar display ops and keeps the discrete ones (`apps/api/test/view-format-rules-schema.test.ts`)
- rejects a scale rule without its high tone and an unknown op (`apps/api/test/view-format-rules-schema.test.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-checklist.spec.ts`)
- the checklist filters the grid through the filter tree (`apps/web/e2e/register-grid-checklist.spec.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-range-copy.spec.ts`)
- a selected range copies as spreadsheet text and Escape clears it (`apps/web/e2e/register-grid-range-copy.spec.ts`)
- the Display option switches the range editing of the grid (`apps/web/e2e/register-grid-range-copy.spec.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-range-fill.spec.ts`)
- fill down copies the top cell into the editable rows below (`apps/web/e2e/register-grid-range-fill.spec.ts`)
- a read-only user fills nothing (`apps/web/e2e/register-grid-range-fill.spec.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-range-paste.spec.ts`)
- a pasted block saves the editable cells and skips the rest (`apps/web/e2e/register-grid-range-paste.spec.ts`)
- a read-only user pastes nothing (`apps/web/e2e/register-grid-range-paste.spec.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-sort.spec.ts`)
- the header menu sorts the grid on the server and the URL keeps the keys (`apps/web/e2e/register-grid-sort.spec.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-totals.spec.ts`)
- the totals row is opt-in and totals the filtered rows on the server (`apps/web/e2e/register-grid-totals.spec.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-visual-rules.spec.ts`)
- a color scale and a data bar paint the numeric column of the loaded rows (`apps/web/e2e/register-grid-visual-rules.spec.ts`)
- a scale needs its second tone; a visual rule never matches and stays a cell rule (`apps/web/src/lib/condFormat.test.ts`)
- the range of the loaded values drives the share of a scale or a bar (`apps/web/src/lib/condFormat.test.ts`)
- rectCells (grid Excel c1) (`apps/web/src/lib/rangeClip.test.ts`)
- and 33 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1373_grid_menus/migration.sql`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/views/saved-views.service.ts`
- `apps/api/vitest.local.mts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/uiGridMenus.ts`
- `apps/web/src/components/ColumnChecklist.tsx`
- `apps/web/src/components/FieldValue.tsx`
- `apps/web/src/components/FormatRulesEditor.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/condFormat.ts`
- `apps/web/src/lib/rangeClip.ts`
- `apps/web/src/lib/rangePaste.ts`
- `apps/web/src/lib/registerChecklist.ts`
- `apps/web/src/lib/registerSort.ts`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/GridMenusSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1373_grid_menus.sql`
- `tools/register-visibility-baseline.json`
Tests:
- `apps/api/test/register-column-values.test.ts`
- `apps/api/test/register-record-totals.test.ts`
- `apps/api/test/register-records-sort.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/view-format-rules-schema.test.ts`
- `apps/web/e2e/register-grid-checklist.spec.ts`
- `apps/web/e2e/register-grid-range-copy.spec.ts`
- `apps/web/e2e/register-grid-range-fill.spec.ts`
- `apps/web/e2e/register-grid-range-paste.spec.ts`
- `apps/web/e2e/register-grid-sort.spec.ts`
- `apps/web/e2e/register-grid-totals.spec.ts`
- `apps/web/e2e/register-grid-visual-rules.spec.ts`
- `apps/web/src/lib/condFormat.test.ts`
- `apps/web/src/lib/rangeClip.test.ts`
- `apps/web/src/lib/rangePaste.test.ts`
- `apps/web/src/lib/registerChecklist.test.ts`
- `apps/web/src/lib/registerSort.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/GridMenusSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-grid-checklist.md`
- `docs/changelog-fragments/2026-12-01-register-grid-scales.md`
- `docs/changelog-fragments/2026-12-01-register-grid-sort.md`
- `docs/changelog-fragments/2026-12-01-register-grid-totals.md`
- `docs/changelog-fragments/2026-12-01-register-range-copy.md`
- `docs/changelog-fragments/2026-12-01-register-range-fill.md`
- `docs/changelog-fragments/2026-12-01-register-range-paste.md`
- `docs/customer/README.md`
- `docs/customer/register-grid-sort.md`
- `docs/customer/register-grid-totals.md`
- `docs/customer/register-range-paste.md`
