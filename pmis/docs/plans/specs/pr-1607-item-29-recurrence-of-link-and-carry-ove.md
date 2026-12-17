# Item 29: recurrence-of link and carry-over of open meeting actions

Spec note for PR #1607, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 29: recurrence-of link and carry-over of open meeting actions
- Base branch: `main`
- Size: 12 files changed (prepared on main eee21f6f75a8 in wave11 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1487_recurrence_carry_over.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/registers/meeting-carry.controller.ts`)
- PUT / (`apps/api/src/registers/meeting-carry.controller.ts`)
- GET /:id/carried-to (`apps/api/src/registers/meeting-carry.controller.ts`)
- POST /:id/carry (`apps/api/src/registers/meeting-carry.controller.ts`)

## Contract paths added
- /meeting-carry-over
- /meeting-carry-over/{id}/carried-to
- /meeting-carry-over/{id}/carry

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (10): recurrence_of, recurrence_open, title, hint, done, opt_title, opt_hint, opt_note, carried_to, carried_to_hint
- ar (10): recurrence_of, recurrence_open, title, hint, done, opt_title, opt_hint, opt_note, carried_to, carried_to_hint

## Tests added
- carried-to read and recurrence_of filter (contract 0.15.9877, migration 8076; the link and carry-over are 0.15.6021 on main) (`apps/api/test/meeting-carry.test.ts`)
- has the column, the patched schedule function, the optional carried_from column once, and EXECUTE for the app on the three functions only (`apps/api/test/meeting-carry.test.ts`)
- is off by default, the write is admin-only with a reason and If-Match, and the carry is refused while off (`apps/api/test/meeting-carry.test.ts`)
- carries only the open actions of the previous meeting, once, and writes the carried_from link (`apps/api/test/meeting-carry.test.ts`)
- filters the register list on recurrence_of (spec #1571), by record id or entity id (`apps/api/test/meeting-carry.test.ts`)
- meeting carry-over option (`apps/web/src/pages/settings/meetingCarry.test.tsx`)
- is off by default, saves with a reason and moves the version (`apps/web/src/pages/settings/meetingCarry.test.tsx`)
- the server refuses a missing reason and a stale version (`apps/web/src/pages/settings/meetingCarry.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1487_recurrence_carry_over/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/registers/meeting-carry.controller.ts`
- `apps/api/src/registers/meeting-carry.schema.ts`
- `apps/api/src/registers/meeting-carry.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/meetingCarry.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/MeetingCarry.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/MeetingCarryOption.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1487_recurrence_carry_over.sql`
Tests:
- `apps/api/test/meeting-carry.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/meetingCarry.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-recurrence-carry-over.md`
- `docs/reference/relations-map.md`
- `docs/spec/recurrence-and-carry-over.md`
