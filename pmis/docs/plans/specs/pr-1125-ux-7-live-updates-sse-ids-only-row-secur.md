# UX-7: live updates (SSE, ids only, row security checked per person)

Spec note for PR #1125, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-7: live updates (SSE, ids only, row security checked per person)
- Base branch: `main`
- Size: 31 files changed, 825 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1165_ui_live_updates.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /stream (`apps/api/src/live/live.controller.ts`)

## Contract paths added
- /live/stream

## Schema models added
- none

## Settings keys referenced
- ui.live_title
- ui.live_note
- ui.live_enabled

## Strings added (key names)
- en (6): live_title, live_note, live_enabled, changed_record, changed_task, changed_dismiss
- ar (6): live_title, live_note, live_enabled, changed_record, changed_task, changed_dismiss

## Tests added
- UX-7 live events (ids only, visibility checked per person) (`apps/api/test/live-events.unit.test.ts`)
- sends an event only to people whose visibility probe says yes, and never carries more than ids (`apps/api/test/live-events.unit.test.ts`)
- asks the probe per person and per event, so a person who lost the right stops receiving (`apps/api/test/live-events.unit.test.ts`)
- sends a burst for the same row once, a failing probe sends nothing, and an ended stream gets nothing (`apps/api/test/live-events.unit.test.ts`)
- refuses a new stream at the limit (`apps/api/test/live-events.unit.test.ts`)
- reads what changed from the address of a successful write only (`apps/api/test/live-events.unit.test.ts`)
- live stream (UX-7) (`apps/api/test/live-stream.test.ts`)
- announces a saved record to people who may read it, with ids only, and to nobody else (`apps/api/test/live-stream.test.ts`)
- needs a session (`apps/api/test/live-stream.test.ts`)
- UX-7 live updates (client) (`apps/web/src/api/live.test.ts`)
- reads events from a stream in pieces and ignores heartbeats (`apps/web/src/api/live.test.ts`)
- maps an event to the queries it makes stale, by id and register key only (`apps/web/src/api/live.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1165_ui_live_updates/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/db/tx.interceptor.ts`
- `apps/api/src/live/live-access.service.ts`
- `apps/api/src/live/live-events.interceptor.ts`
- `apps/api/src/live/live-events.service.ts`
- `apps/api/src/live/live.controller.ts`
- `apps/api/src/presence/presence.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/workflow/task-detail.service.ts`
- `apps/web/src/api/live.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/EditingNotice.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.presence.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1165_ui_live_updates.sql`
Tests:
- `apps/api/test/live-events.unit.test.ts`
- `apps/api/test/live-stream.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/api/live.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-ux7-live.md`
- `docs/specs/ux7-live-updates.md`
