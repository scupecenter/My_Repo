# feat: voice notes on site, task and snag (M-voice, migration 2520), default OFF

Spec note for PR #1926, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: voice notes on site, task and snag (M-voice, migration 2520), default OFF
- Base branch: `main`
- Size: 32 files changed, 2095 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2520_voice_notes.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /voice-notes/config (`apps/api/src/voice/voice.controller.ts`)
- PUT /voice-notes/config (`apps/api/src/voice/voice.controller.ts`)
- GET /voice-notes (`apps/api/src/voice/voice.controller.ts`)
- POST /voice-notes (`apps/api/src/voice/voice.controller.ts`)
- GET /voice-notes/:id/audio (`apps/api/src/voice/voice.controller.ts`)
- PUT /voice-notes/:id/transcript (`apps/api/src/voice/voice.controller.ts`)
- POST /voice-notes/:id/withdraw (`apps/api/src/voice/voice.controller.ts`)
- POST /admin/voice-notes/purge (`apps/api/src/voice/voice.controller.ts`)

## Contract paths added
- /voice-notes/config
- /voice-notes
- /voice-notes/{id}/audio
- /voice-notes/{id}/transcript
- /voice-notes/{id}/withdraw
- /admin/voice-notes/purge

## Schema models added
- none

## Settings keys referenced
- vns.title
- vns.note
- vns.enabled
- vns.transcript
- vns.secs
- vns.mb
- vns.days
- vns.days_none
- vns.days_note
- common.save
- settings.audited
- vns.purge_title
- vns.purge_off
- vns.purge_note
- vns.purge_run
- vns.purged

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- voice notes (`apps/api/test/voice-notes.test.ts`)
- are off by default: no note is accepted until Settings switches them on (`apps/api/test/voice-notes.test.ts`)
- an administrator switches them on, a note is recorded, listed, streamed in ranges, typed and withdrawn (`apps/api/test/voice-notes.test.ts`)
- refuses what is not a voice recording, a note that is too long, and one the caller may not add (`apps/api/test/voice-notes.test.ts`)
- a person outside the region does not see the site, the note or its audio; only the author or an administrator withdraws (`apps/api/test/voice-notes.test.ts`)
- the app role has no direct access to the table, and the audio of a note cannot be changed (`apps/api/test/voice-notes.test.ts`)
- the retention run is refused while retention is empty, and takes only notes older than the setting (`apps/api/test/voice-notes.test.ts`)
- voice note audio type (`apps/api/test/voice-unit.test.ts`)
- accepts what a phone and a browser record (`apps/api/test/voice-unit.test.ts`)
- refuses video, scripts, pictures, executables and short files (`apps/api/test/voice-unit.test.ts`)
- voice note range requests (`apps/api/test/voice-unit.test.ts`)
- reads one range (`apps/api/test/voice-unit.test.ts`)
- refuses a bad range (`apps/api/test/voice-unit.test.ts`)
- voice notes (`apps/web/src/pages/voiceNotes.test.tsx`)
- shows nothing while the switch is off (`apps/web/src/pages/voiceNotes.test.tsx`)
- the setting turns it on, with retention empty (never) by default and a reason on save (`apps/web/src/pages/voiceNotes.test.tsx`)
- refuses a retention below 30 days in the form (`apps/web/src/pages/voiceNotes.test.tsx`)
- lists a note, takes a typed transcript and lets the author withdraw it (`apps/web/src/pages/voiceNotes.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2520_voice_notes/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/voice/voice-sniff.ts`
- `apps/api/src/voice/voice.controller.ts`
- `apps/api/src/voice/voice.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/voice.ts`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/components/VoiceNotes.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.voice.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/VoiceSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/2520_voice_notes.sql`
Tests:
- `apps/api/test/voice-notes.test.ts`
- `apps/api/test/voice-unit.test.ts`
- `apps/web/src/lib/unsavedGuardCoverage.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/voiceNotes.test.tsx`
- `apps/web/src/test/setup.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-voice-notes.md`
- `docs/ops/data-reset.md`
