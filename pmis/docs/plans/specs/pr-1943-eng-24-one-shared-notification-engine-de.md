# ENG-24: one shared notification engine (default OFF)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Spec note for PR #1943, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-24: one shared notification engine (default OFF)
- Base branch: `main`
- Size: 30 files changed, 3934 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3031_eng24_producers_core.sql, 3032_eng24_producers_sched.sql, 3033_eng24_doors_values.sql, 3034_eng24_doors_select.sql, 3035_eng24_doors_ticks.sql, 4919_unified_notifications.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /notifications-module (`apps/api/src/settings/settings-screens.controller.ts`)
- PUT /notifications-module (`apps/api/src/settings/settings-screens.controller.ts`)

## Contract paths added
- /settings/notifications-module

## Schema models added
- none

## Settings keys referenced
- np.module_title
- np.module_note
- np.module_on
- np.module_off
- common.edit
- settings.audited
- np.module_enabled
- np.module_help

## Strings added (key names)
- en (6): module_title, module_note, module_on, module_off, module_enabled, module_help
- ar (6): module_title, module_note, module_on, module_off, module_enabled, module_help

## Tests added
- the unified notifications module (ENG-24, 3030) (`apps/api/test/eng24-notifications.test.ts`)
- is off by default, changes with System Admin + reason + step-up + If-Match, and audits (`apps/api/test/eng24-notifications.test.ts`)
- writes exactly the same rows OFF and ON (dedupe modes mirror the producers) (`apps/api/test/eng24-notifications.test.ts`)
- module ON logs an unknown kind loudly and still delivers it; OFF stays silent (`apps/api/test/eng24-notifications.test.ts`)
- Settings > Notifications > unified module (ENG-24) (`apps/web/src/pages/settings/NotificationsModule.test.tsx`)
- is off by default and the admin turns it on with a reason (`apps/web/src/pages/settings/NotificationsModule.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3031_eng24_producers_core/migration.sql`
- `apps/api/prisma/migrations/3032_eng24_producers_sched/migration.sql`
- `apps/api/prisma/migrations/3033_eng24_doors_values/migration.sql`
- `apps/api/prisma/migrations/3034_eng24_doors_select/migration.sql`
- `apps/api/prisma/migrations/3035_eng24_doors_ticks/migration.sql`
- `apps/api/prisma/migrations/4919_unified_notifications/migration.sql`
- `apps/api/src/settings/settings-screens.controller.ts`
- `apps/api/src/settings/settings-screens.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/settings/Notifications.tsx`
- `contracts/openapi.yaml`
- `db/sql/3031_eng24_producers_core.sql`
- `db/sql/3032_eng24_producers_sched.sql`
- `db/sql/3033_eng24_doors_values.sql`
- `db/sql/3034_eng24_doors_select.sql`
- `db/sql/3035_eng24_doors_ticks.sql`
- `db/sql/4919_unified_notifications.sql`
Tests:
- `apps/api/test/eng24-notifications.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/NotificationsModule.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-unified-notifications.md`
- `docs/spec/4919-unified-notifications.md`

## Done (verified 2026-12-09)

#1943 merged; all six migration mirrors, the route, tests and the spec doc on main
