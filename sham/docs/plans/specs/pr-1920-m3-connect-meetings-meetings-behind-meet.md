# M3 Connect > Meetings: meetings behind meetings.features (2120)

Spec note for PR #1920, extracted from the diff against its base branch (`m2-channels`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: M3 Connect > Meetings: meetings behind meetings.features (2120)
- Base branch: `m2-channels`
- Size: 35 files changed, 4661 insertions(+), 28 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2120_meetings.sql, 2121_meeting_site_minutes.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/meetings-features (`apps/api/src/meetings/meetings-settings.controller.ts`)
- PUT /settings/meetings-features (`apps/api/src/meetings/meetings-settings.controller.ts`)
- GET /meetings/features (`apps/api/src/meetings/meetings.controller.ts`)
- GET /meetings/presence (`apps/api/src/meetings/meetings.controller.ts`)
- GET /meetings/site/:siteId/minutes (`apps/api/src/meetings/meetings.controller.ts`)
- GET /meetings/:id/site-view (`apps/api/src/meetings/meetings.controller.ts`)
- GET /meetings (`apps/api/src/meetings/meetings.controller.ts`)
- POST /meetings (`apps/api/src/meetings/meetings.controller.ts`)
- GET /meetings/:id (`apps/api/src/meetings/meetings.controller.ts`)
- PATCH /meetings/:id (`apps/api/src/meetings/meetings.controller.ts`)
- POST /meetings/:id/cancel (`apps/api/src/meetings/meetings.controller.ts`)
- POST /meetings/:id/respond (`apps/api/src/meetings/meetings.controller.ts`)
- PUT /meetings/:id/minutes (`apps/api/src/meetings/meetings.controller.ts`)
- POST /meetings/:id/decisions (`apps/api/src/meetings/meetings.controller.ts`)
- POST /meetings/decisions/:id/task (`apps/api/src/meetings/meetings.controller.ts`)
- PUT /me/presence (`apps/api/src/meetings/meetings.controller.ts`)

## Contract paths added
- /meetings
- /meetings/features
- /meetings/presence
- /meetings/site/{site_id}/minutes
- /meetings/{meeting_id}
- /meetings/{meeting_id}/site-view
- /meetings/{meeting_id}/cancel
- /meetings/{meeting_id}/respond
- /meetings/{meeting_id}/minutes
- /meetings/{meeting_id}/decisions
- /meetings/decisions/{decision_id}/task
- /me/presence
- /settings/meetings-features

## Schema models added
- none

## Settings keys referenced
- metset.title
- metset.note
- metset.enabled
- metset.enabled_note
- metset.join
- metset.join_note
- metset.maybe
- metset.maybe_note
- metset.minutes_edit
- metset.minutes_organizer
- metset.minutes_participants
- threads.updated
- threads.never
- threads.readonly
- common.save
- settings.audited
- metset.confirm

## Strings added (key names)
- en (75): back, add, section_connect_meetings, off, empty, site_empty, site_view_note, new, create, new_hint, title, body, starts, ends, site, provider, provider_none, provider_zoom, provider_google_meet, provider_teams, provider_other, join_url, location, participants, upcoming
- ar (75): back, add, section_connect_meetings, off, empty, site_empty, site_view_note, new, create, new_hint, title, body, starts, ends, site, provider, provider_none, provider_zoom, provider_google_meet, provider_teams, provider_other, join_url, location, participants, upcoming

## Tests added
- the site-level minutes read (2121) (`apps/api/test/meetings-site-minutes.test.ts`)
- a site viewer who does not attend lists the meetings of the site and reads the minutes; both reads are audited (`apps/api/test/meetings-site-minutes.test.ts`)
- the caller-scoped reads are unchanged: a non-participant still cannot read the meeting the ordinary way (`apps/api/test/meetings-site-minutes.test.ts`)
- a user whose regions do not cover the site cannot use the site-level read; no audit row is written (`apps/api/test/meetings-site-minutes.test.ts`)
- the module switch gates the site-level read too (403 while off) (`apps/api/test/meetings-site-minutes.test.ts`)
- the meetings.features switch (M3) (`apps/api/test/meetings.test.ts`)
- is off by default: creating a meeting is refused, the features read shows enabled false (`apps/api/test/meetings.test.ts`)
- creates a meeting with a join link; invitees are notified; a stranger cannot read it (`apps/api/test/meetings.test.ts`)
- list filters by site_id (M11): only the meetings of that site, still caller-scoped; a bad id is 400 (`apps/api/test/meetings.test.ts`)
- RSVP: an invitee answers, the organizer is notified; maybe honours allow_maybe (`apps/api/test/meetings.test.ts`)
- the organizer updates with If-Match and cancels; a participant cannot; a cancelled meeting stays cancelled (`apps/api/test/meetings.test.ts`)
- minutes: the organizer writes; a participant only while minutes_edit = participants (`apps/api/test/meetings.test.ts`)
- decisions: a participant records one; linking an unknown task is refused; a stranger cannot add (`apps/api/test/meetings.test.ts`)
- settings: admin-only write with reason, If-Match and audit (`apps/api/test/meetings.test.ts`)
- availability status: set mine, read others; an expired until reads as available (`apps/api/test/meetings.test.ts`)
- connect meetings (M3) (`apps/web/src/pages/connectMeetings.test.tsx`)
- hides the meetings tab while the module is off (`apps/web/src/pages/connectMeetings.test.tsx`)
- creates a meeting with a join link and shows it in the upcoming list (`apps/web/src/pages/connectMeetings.test.tsx`)
- an invitee answers the invitation and the organizer sees the RSVP (`apps/web/src/pages/connectMeetings.test.tsx`)
- the organizer writes minutes and records a decision linked to a task (`apps/web/src/pages/connectMeetings.test.tsx`)
- the settings screen edits every option with a reason and a step-up (`apps/web/src/pages/connectMeetings.test.tsx`)
- sets my availability status from the Connect header (`apps/web/src/pages/connectMeetings.test.tsx`)
- Site Meetings tab (M11 + 2121) (`apps/web/src/pages/siteMeetings.test.tsx`)
- hides the tab while meetings are off (`apps/web/src/pages/siteMeetings.test.tsx`)
- lists the meetings of the site only, with a minutes chip and a deep link to the detail for the caller\ (`apps/web/src/pages/siteMeetings.test.tsx`)
- a meeting of the site the caller does not attend opens its minutes inline (2121, the audited site-level read) (`apps/web/src/pages/siteMeetings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2120_meetings/migration.sql`
- `apps/api/prisma/migrations/2121_meeting_site_minutes/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/meetings/meetings-settings.controller.ts`
- `apps/api/src/meetings/meetings.controller.ts`
- `apps/api/src/meetings/meetings.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/mt.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.org.ts`
- `apps/web/src/mocks/orgData.ts`
- `apps/web/src/pages/Connect.tsx`
- `apps/web/src/pages/Meetings.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/SiteMeetings.tsx`
- `apps/web/src/pages/settings/MeetingsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2120_meetings.sql`
- `db/sql/2121_meeting_site_minutes.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/meetings-site-minutes.test.ts`
- `apps/api/test/meetings.test.ts`
- `apps/web/src/pages/connectMeetings.test.tsx`
- `apps/web/src/pages/siteMeetings.test.tsx`
- `tests/db-security/cases/63_meetings.sql`
- `tests/db-security/cases/64_meeting_site_minutes.sql`
- `tests/db-security/sql/01_fixtures.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-m3-connect-meetings.md`
- `docs/changelog-fragments/2026-12-03-m3-site-minutes.md`
