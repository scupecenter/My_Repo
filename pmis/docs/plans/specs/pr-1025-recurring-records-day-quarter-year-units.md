# Recurring records: day, quarter, year units and Repeat this record (R2-8, 0953)

Spec note for PR #1025, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Recurring records: day, quarter, year units and Repeat this record (R2-8, 0953)
- Base branch: `main`
- Size: 16 files changed, 378 insertions(+), 24 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 953_pm_schedule_units.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- pm.repeat_name
- pm.repeat_missing
- pm.repeat_note
- common.cancel
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (8): save_title, unit_day, unit_quarter, unit_year, repeat, repeat_name, repeat_note, repeat_missing
- ar (8): save_title, unit_day, unit_quarter, unit_year, repeat, repeat_name, repeat_note, repeat_missing

## Tests added
- R2-8: a schedule can repeat every N days, quarters or years, and the next due date steps by that unit (`apps/api/test/pm-schedules.test.ts`)
- R2-8 repeatFromRecord (`apps/web/src/pages/settings/PmSchedulesSettings.test.ts`)
- copies plain values, not dates, people, read-only or empty fields, and starts monthly from today (`apps/web/src/pages/settings/PmSchedulesSettings.test.ts`)
- keeps the id unique and the name within 120 characters (`apps/web/src/pages/settings/PmSchedulesSettings.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0953_pm_schedule_units/migration.sql`
- `apps/api/src/registers/pm-schedules.schema.ts`
- `apps/web/src/api/pmSchedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/PmSchedulesSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/953_pm_schedule_units.sql`
Tests:
- `apps/api/test/pm-schedules.test.ts`
- `apps/web/src/pages/settings/PmSchedulesSettings.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-recurring-records.md`
