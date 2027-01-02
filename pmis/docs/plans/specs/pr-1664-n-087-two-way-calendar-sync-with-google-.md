# N-087: two-way calendar sync with Google and Outlook (off by default)

Spec note for PR #1664, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-087: two-way calendar sync with Google and Outlook (off by default)
- Base branch: `main`
- Size: 26 files changed, 2477 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021523_calendar_sync.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/integrations/calendar-sync.controller.ts`)
- PUT / (`apps/api/src/integrations/calendar-sync.controller.ts`)
- PUT /apps/:provider (`apps/api/src/integrations/calendar-sync.controller.ts`)
- GET /events (`apps/api/src/integrations/calendar-sync.controller.ts`)
- GET /callback (`apps/api/src/integrations/calendar-sync.controller.ts`)
- POST /:provider/connect (`apps/api/src/integrations/calendar-sync.controller.ts`)
- DELETE /:provider (`apps/api/src/integrations/calendar-sync.controller.ts`)

## Contract paths added
- /settings/calendar-sync
- /settings/calendar-sync/apps/{provider}
- /me/calendar-sync
- /me/calendar-sync/events
- /me/calendar-sync/callback
- /me/calendar-sync/{provider}/connect
- /me/calendar-sync/{provider}

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (39): title, note, on, off, locked, values, push_on, push_off, pull_on, pull_off, edit, apps, apps_note, redirect, no_base, p_google, p_microsoft, configured, not_configured, set_client, enabled, push, pull, poll, days
- ar (39): title, note, on, off, locked, values, push_on, push_off, pull_on, pull_off, edit, apps, apps_note, redirect, no_base, p_google, p_microsoft, configured, not_configured, set_client, enabled, push, pull, poll, days

## Tests added
- providers (fake HTTP) (`apps/api/test/calendar-sync.test.ts`)
- google: makes the app calendar, pushes an all-day event and reads the main calendar (`apps/api/test/calendar-sync.test.ts`)
- microsoft: reads an all-day event with an end at midnight as ending the day before (`apps/api/test/calendar-sync.test.ts`)
- a revoked grant is an auth error and carries no body (`apps/api/test/calendar-sync.test.ts`)
- calendar sync doors (`apps/api/test/calendar-sync.test.ts`)
- is off by default; a person sees no connection and no events; a wrong state saves nothing (`apps/api/test/calendar-sync.test.ts`)
- the worker doors refuse a call outside the job context (`apps/api/test/calendar-sync.test.ts`)
- calendar sync (`apps/web/src/pages/calendarSync.test.tsx`)
- is off by default, turns on with a reason, and keeps the client secret write only (`apps/web/src/pages/calendarSync.test.tsx`)
- a person connects and disconnects their own calendar; the section is hidden while the sync is off (`apps/web/src/pages/calendarSync.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021523_calendar_sync/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/integrations/calendar-sync.controller.ts`
- `apps/api/src/integrations/calendar-sync.providers.ts`
- `apps/api/src/integrations/calendar-sync.schema.ts`
- `apps/api/src/integrations/calendar-sync.service.ts`
- `apps/web/src/api/calendarSync.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CalendarSyncSection.tsx`
- `apps/web/src/components/MyWorkCalendar.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.profile.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Profile.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CalendarSyncSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021523_calendar_sync.sql`
Tests:
- `apps/api/test/calendar-sync.test.ts`
- `apps/web/src/pages/calendarSync.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-calendar-sync.md`
- `docs/ops/calendar-sync.md`
- `docs/ops/data-reset.md`
