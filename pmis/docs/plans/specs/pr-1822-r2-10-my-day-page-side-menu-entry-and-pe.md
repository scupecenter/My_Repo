# R2-10: My day page, side-menu entry and per-block switches (migration 1846)

Spec note for PR #1822, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R2-10: My day page, side-menu entry and per-block switches (migration 1846)
- Base branch: `main`
- Size: 21 files changed, 491 insertions(+), 76 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1846_my_day_menu_blocks.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.my_day_blocks
- ui.my_day_blocks_note

## Strings added (key names)
- en (18): my_day, my_day_blocks, my_day_blocks_note, late, due_today, awaiting, mentions, followups, plan, followed, open_all, nothing, more, approve, review, page_note, page_off, page_link
- ar (17): my_day, my_day_blocks, my_day_blocks_note, late, due_today, awaiting, mentions, followups, plan, open_all, nothing, more, approve, review, page_note, page_off, page_link

## Tests added
- R2-10: the My day page (`apps/web/src/pages/myDayPage.test.tsx`)
- opens from the strip and shows its six blocks, each with a link to its full screen (`apps/web/src/pages/myDayPage.test.tsx`)
- a block switched off in Settings > Screens > Interface leaves the page (`apps/web/src/pages/myDayPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1846_my_day_menu_blocks/migration.sql`
- `apps/api/src/me/me.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/MyDayStrip.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/MyDay.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1846_my_day_menu_blocks.sql`
Tests:
- `apps/api/test/misc.test.ts`
- `apps/api/test/x-insights.test.ts`
- `apps/web/src/pages/myDayPage.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-r2-10-my-day-page.md`
- `docs/reference/relations-map.md`
