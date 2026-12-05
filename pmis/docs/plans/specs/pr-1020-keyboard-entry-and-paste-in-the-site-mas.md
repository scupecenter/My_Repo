# Keyboard entry and paste in the Site Master grid (R2-14)

Spec note for PR #1020, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Keyboard entry and paste in the Site Master grid (R2-14)
- Base branch: `main`
- Size: 19 files changed, 424 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1101_grid_keyboard.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.gk_title
- ui.gk_note
- ui.gk_enabled

## Strings added (key names)
- en (7): paste_done_one, paste_done_other, copied_one, copied_other, gk_title, gk_note, gk_enabled
- ar (7): paste_done_one, paste_done_other, copied_one, copied_other, gk_title, gk_note, gk_enabled

## Tests added
- the grid_keyboard section (1101): a switch, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- keyboard and paste (R2-14) (`apps/web/src/components/SiteMasterGrid.test.tsx`)
- pastes a block from the selected cell through the cell save, skipping read-only cells (`apps/web/src/components/SiteMasterGrid.test.tsx`)
- fills one pasted value over the selection, fills down with Ctrl+D, copies the selection, and moves with the arrows (`apps/web/src/components/SiteMasterGrid.test.tsx`)
- grid clipboard (`apps/web/src/lib/gridClipboard.test.ts`)
- reads spreadsheet text: tabs, line breaks, a trailing break, quotes (`apps/web/src/lib/gridClipboard.test.ts`)
- writes it back the same way (`apps/web/src/lib/gridClipboard.test.ts`)
- plans the targets: from the top-left, one value fills the selection, never more than the cap (`apps/web/src/lib/gridClipboard.test.ts`)
- saves the grid keyboard switch (`apps/web/src/pages/interfaceSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1101_grid_keyboard/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/gridClipboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1101_grid_keyboard.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/SiteMasterGrid.test.tsx`
- `apps/web/src/lib/gridClipboard.test.ts`
- `apps/web/src/pages/interfaceSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-grid-keyboard.md`
- `docs/ops/grid-keyboard.md`
