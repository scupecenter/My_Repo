# ENG-28: one shared calendar engine (SLA calendars, default OFF)

Spec note for PR #1983, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-28: one shared calendar engine (SLA calendars, default OFF)
- Base branch: `main`
- Size: 21 files changed, 847 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3150_calendar_engine.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /calendar/engine (`apps/api/src/calendar/calendar.controller.ts`)
- PUT /calendar/engine (`apps/api/src/calendar/calendar.controller.ts`)

## Contract paths added
- /settings/calendar/engine

## Schema models added
- none

## Settings keys referenced
- cal.engine_title
- cal.engine_on
- cal.engine_off
- cal.engine_note
- cal.engine_turn_on
- cal.engine_turn_off
- settings.audited
- cal.engine_confirm_on
- cal.engine_confirm_off

## Strings added (key names)
- en (8): engine_title, engine_on, engine_off, engine_note, engine_turn_on, engine_turn_off, engine_confirm_on, engine_confirm_off
- ar (8): engine_title, engine_on, engine_off, engine_note, engine_turn_on, engine_turn_off, engine_confirm_on, engine_confirm_off

## Tests added
- GET/PUT /settings/calendar/engine (`apps/api/test/calendar-engine.test.ts`)
- is off by default, refuses a plain user, a missing reason and a stale tag, and audits the switch (`apps/api/test/calendar-engine.test.ts`)
- changes the escalation count only when the engine is on, and the dashboard calendar flags equal the engine (`apps/api/test/calendar-engine.test.ts`)
- ENG-28: the shared calendar engine switch (Settings, Work calendar) (`apps/web/src/pages/settingsScreens.test.tsx`)
- is off by default, needs If-Match and a reason, and turns on with a reason (`apps/web/src/pages/settingsScreens.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3150_calendar_engine/migration.sql`
- `apps/api/src/calendar/calendar.controller.ts`
- `apps/api/src/calendar/calendar.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/Calendar.tsx`
- `contracts/openapi.yaml`
- `db/sql/3150_calendar_engine.sql`
Tests:
- `apps/api/test/calendar-engine.test.ts`
- `apps/api/test/global-setup.ts`
- `apps/api/test/helpers.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-eng28-calendar-engine.md`
- `docs/specs/eng-28-calendar-engine.md`
