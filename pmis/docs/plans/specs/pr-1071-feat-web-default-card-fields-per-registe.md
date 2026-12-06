# feat(web): default card fields per register board in Settings (0993)

Spec note for PR #1071, extracted from the diff against its base branch (`feat/board-lanes-card-fields`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): default card fields per register board in Settings (0993)
- Base branch: `feat/board-lanes-card-fields`
- Size: 18 files changed, 391 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0993_board_card_fields.sql, 993_board_card_fields.sql
- Contract (`contracts/openapi.yaml`): changed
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
- en (2): board_cards, board_cards_hint
- ar (2): board_cards, board_cards_hint

## Tests added
- the board_cards section (0993): a register key to up to 4 field codes, closed, saved on its own, and the other sections keep their value (`apps/api/test/ui-features.test.ts`)
- Settings: default card fields per register board (0993) (`apps/web/src/components/boardCardsEditor.test.tsx`)
- ticks a field of a register into its list, and removes the register entry when none is left (`apps/web/src/components/boardCardsEditor.test.tsx`)
- shows a ticked field as ticked and unticking it removes the entry (`apps/web/src/components/boardCardsEditor.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0993_board_card_fields/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/BoardCardsEditor.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/0993_board_card_fields.sql`
- `db/sql/0993_board_card_fields.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/boardCardsEditor.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-board-card-defaults.md`
