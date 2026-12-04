# Similar-record warning while typing (records UX 5)

Spec note for PR #1074, extracted from the diff against its base branch (`feat/board-add`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Similar-record warning while typing (records UX 5)
- Base branch: `feat/board-add`
- Size: 17 files changed, 251 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1106_similar_warning.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.similar_warning_title
- ui.similar_warning_note
- ui.similar_warning_enabled
- ui.similar_warning_min_chars

## Strings added (key names)
- en (6): similar_title_one, similar_title_other, similar_warning_title, similar_warning_note, similar_warning_enabled, similar_warning_min_chars
- ar (6): similar_title_one, similar_title_other, similar_warning_title, similar_warning_note, similar_warning_enabled, similar_warning_min_chars

## Tests added
- the similar_warning section (1106): switches, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- saves the similar_warning switches (`apps/web/src/pages/interfaceSettings.test.tsx`)
- Similar-record warning while typing (1106) (`apps/web/src/pages/registerSimilar.test.tsx`)
- lists records that match what is typed in the main text field of a new record (`apps/web/src/pages/registerSimilar.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1106_similar_warning/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1106_similar_warning.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/interfaceSettings.test.tsx`
- `apps/web/src/pages/registerSimilar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-similar-warning.md`
- `docs/ops/similar-warning.md`
