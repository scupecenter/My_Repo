# Inline add row at the register grid foot (records UX 2)

Spec note for PR #1076, extracted from the diff against its base branch (`feat/similar-warning`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Inline add row at the register grid foot (records UX 2)
- Base branch: `feat/similar-warning`
- Size: 19 files changed, 289 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1107_grid_add_row.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.grid_add_row_title
- ui.grid_add_row_note
- ui.grid_add_row_enabled

## Strings added (key names)
- en (5): grid_add, grid_added, grid_add_row_title, grid_add_row_note, grid_add_row_enabled
- ar (5): grid_add, grid_added, grid_add_row_title, grid_add_row_note, grid_add_row_enabled

## Tests added
- the grid_add_row section (1107): switches, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- saves the grid_add_row switches (`apps/web/src/pages/interfaceSettings.test.tsx`)
- Add row at the foot of the register grid (1107) (`apps/web/src/pages/registerGridAdd.test.tsx`)
- adds a record from the row on a register that is not site scoped (`apps/web/src/pages/registerGridAdd.test.tsx`)
- has no add row on a site scoped register (`apps/web/src/pages/registerGridAdd.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1107_grid_add_row/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/GridAddRow.tsx`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1107_grid_add_row.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/interfaceSettings.test.tsx`
- `apps/web/src/pages/registerGridAdd.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-grid-add-row.md`
- `docs/ops/grid-add-row.md`
