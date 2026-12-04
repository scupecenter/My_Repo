# feat(calendar): calendar feed reads the expiry radar list (item 13)

Spec note for PR #1582, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(calendar): calendar feed reads the expiry radar list (item 13)
- Base branch: `main`
- Size: 28 files changed, 617 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1530_calendar_feed_radar.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /calendar-timeline (`apps/api/src/me/me.controller.ts`)

## Contract paths added
- /me/calendar-timeline

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (27): title, hint, empty, planned, permit_expiry, dlp_end, tool_calibration, meeting, field_trip, vehicle_due, pm_due, issue_due, invoice_due, deliverable_due, ics, feed_door_hint, feed_off, feed_on_unread, feed_on_read, cf_expiry_radar, cf_expiry_radar_hint, cf_issue_due, cf_issue_due_hint, cf_invoice_due, cf_invoice_due_hint
- ar (27): title, hint, empty, planned, permit_expiry, dlp_end, tool_calibration, meeting, field_trip, vehicle_due, pm_due, issue_due, invoice_due, deliverable_due, ics, feed_door_hint, feed_off, feed_on_unread, feed_on_read, cf_expiry_radar, cf_expiry_radar_hint, cf_issue_due, cf_issue_due_hint, cf_invoice_due, cf_invoice_due_hint

## Tests added
- writes the ten new kinds as all-day lines (`apps/api/test/calendar-feed.test.ts`)
- lists seven kinds, all off by default, and saves one with a reason (`apps/web/src/pages/calendarFeedSettings.test.tsx`)
- item 13: calendar feed door on My Work (`apps/web/src/pages/myWorkFeedDoor.test.tsx`)
- shows the feed state and links to the profile (`apps/web/src/pages/myWorkFeedDoor.test.tsx`)
- item 13: timeline on My Work (`apps/web/src/pages/myWorkFeedDoor.test.tsx`)
- lists my dated lines of the next 30 days (`apps/web/src/pages/myWorkFeedDoor.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1530_calendar_feed_radar/migration.sql`
- `apps/api/src/me/me.controller.ts`
- `apps/api/src/me/me.service.ts`
- `apps/api/src/workflow/ics.ts`
- `apps/web/src/api/calendarFeed.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/MyWorkTimeline.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.profile.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1530_calendar_feed_radar.sql`
Tests:
- `apps/api/test/calendar-feed.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/calendarFeedSettings.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/myWorkFeedDoor.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-calendar-feed-radar.md`
- `docs/customer/calendar-feed-and-sync.md`
- `docs/spec/calendar-feed-kinds.md`
