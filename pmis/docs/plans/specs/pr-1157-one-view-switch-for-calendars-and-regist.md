# One view switch for calendars and register tabs, tasks board on the shared board

Spec note for PR #1157, extracted from the diff against its base branch (`feat/calendar-resize`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: One view switch for calendars and register tabs, tasks board on the shared board
- Base branch: `feat/calendar-resize`
- Size: 27 files changed, 415 insertions(+), 91 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1047_view_switch.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- vss.default_title
- vss.default_note
- vss.remember
- vss.remember_note
- tstd.settings_updated
- common.save
- common.cancel
- tstd.settings_read_only
- vss.title
- settings.audited

## Strings added (key names)
- en (1): section_screens_view-switch
- ar (1): section_screens_view-switch

## Tests added
- the view switch follows its settings (${c.locale}, ${c.w}px) (`apps/web/e2e/view-switch.spec.ts`)
- ViewSwitch (`apps/web/src/pages/viewSwitch.test.tsx`)
- presses one option, and the arrow keys, Home and End move the choice (`apps/web/src/pages/viewSwitch.test.tsx`)
- Settings sets the default calendar view and remembering, with a reason (`apps/web/src/pages/viewSwitch.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1047_view_switch/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/viewSwitch.ts`
- `apps/web/src/components/Board.tsx`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/TasksBoard.tsx`
- `apps/web/src/components/ViewSwitch.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/ViewSwitchSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1047_view_switch.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/view-switch.spec.ts`
- `apps/web/src/components/calendarGrid.test.tsx`
- `apps/web/src/pages/registerCalendar.test.tsx`
- `apps/web/src/pages/viewSwitch.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-view-switch.md`
- `docs/customer/README.md`
- `docs/customer/view-switch.md`
- `docs/reference/relations-map.md`
