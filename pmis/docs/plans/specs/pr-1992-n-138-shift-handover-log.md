# N-138 Shift Handover Log

Spec note for PR #1992, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-138 Shift Handover Log
- Base branch: `main`
- Size: 25 files changed, 1565 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2830_shift_handover.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/shift-handover/shift-handover.controller.ts`)
- POST / (`apps/api/src/shift-handover/shift-handover.controller.ts`)
- PATCH /:id (`apps/api/src/shift-handover/shift-handover.controller.ts`)
- POST /:id/submit (`apps/api/src/shift-handover/shift-handover.controller.ts`)
- POST /:id/confirm (`apps/api/src/shift-handover/shift-handover.controller.ts`)
- DELETE /:id (`apps/api/src/shift-handover/shift-handover.controller.ts`)

## Contract paths added
- /sites/{site_id}/shift-handovers
- /sites/{site_id}/shift-handovers/{handover_id}
- /sites/{site_id}/shift-handovers/{handover_id}/submit
- /sites/{site_id}/shift-handovers/{handover_id}/confirm

## Schema models added
- none

## Settings keys referenced
- common.loading
- sh.set_title
- sh.note
- sh.set_enabled
- sh.set_notify
- sh.set_require
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- shift handover log (`apps/api/test/shift-handover.test.ts`)
- a draft is saved, edited, submitted and confirmed; a submitted note can no longer be edited (`apps/api/test/shift-handover.test.ts`)
- refuses an empty label or empty notes and an unknown site (`apps/api/test/shift-handover.test.ts`)
- the table is closed to direct reads: only the doors write (`apps/api/test/shift-handover.test.ts`)
- Shift handover panel (N-138) (`apps/web/src/components/ShiftHandover.test.tsx`)
- shows nothing while the setting is off (the default) (`apps/web/src/components/ShiftHandover.test.tsx`)
- writes a note, submits it and confirms it; a blank note cannot be saved (`apps/web/src/components/ShiftHandover.test.tsx`)
- reads in Arabic (`apps/web/src/components/ShiftHandover.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/2830_shift_handover/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/shift-handover/shift-handover.controller.ts`
- `apps/api/src/shift-handover/shift-handover.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/shiftHandover.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/ShiftHandover.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.sites.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/ShiftHandoverSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2830_shift_handover.sql`
Tests:
- `apps/api/test/shift-handover.test.ts`
- `apps/web/src/components/ShiftHandover.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-n138-shift-handover-log.md`
- `docs/reference/relations-map.md`
- `docs/specs/n138-shift-handover-log.md`
