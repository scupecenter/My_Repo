# Add card in every register board column (records UX 3)

Spec note for PR #1073, extracted from the diff against its base branch (`feat/field-hints`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Add card in every register board column (records UX 3)
- Base branch: `feat/field-hints`
- Size: 20 files changed, 226 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1105_board_add.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.board_add_title
- ui.board_add_note
- ui.board_add_enabled

## Strings added (key names)
- en (4): add_card, board_add_title, board_add_note, board_add_enabled
- ar (4): add_card, board_add_title, board_add_note, board_add_enabled

## Tests added
- the board_add section (1105): switches, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- saves the board_add switches (`apps/web/src/pages/interfaceSettings.test.tsx`)
- Add card at the foot of a column opens the new-record form (1105) (`apps/web/src/pages/registerBoardTraits.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1105_board_add/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1105_board_add.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/interfaceSettings.test.tsx`
- `apps/web/src/pages/registerBoardTraits.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-board-add.md`
- `docs/ops/board-add.md`
