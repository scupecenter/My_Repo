# Recurring records: optional automatic due notice, OFF by default (R2-8)

Spec note for PR #1103, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Recurring records: optional automatic due notice, OFF by default (R2-8)
- Base branch: `main`
- Size: 16 files changed, 257 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1164_pm_due_notice.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- pm.notify_due
- pm.notify_due_note
- common.save
- common.cancel
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (2): notify_due, notify_due_note
- ar (2): notify_due, notify_due_note

## Tests added
- the automatic notice is OFF by default, switches on with the schedules, keeps through Create draft, and never creates a record (`apps/api/test/pm-schedules.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1164_pm_due_notice/migration.sql`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/registers/pm-schedules.schema.ts`
- `apps/api/src/registers/pm-schedules.service.ts`
- `apps/web/src/api/pmSchedules.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/PmSchedulesSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1164_pm_due_notice.sql`
Tests:
- `apps/api/test/pm-schedules.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-r28-due-notice.md`
- `docs/specs/r28-recurring-due-notice.md`
