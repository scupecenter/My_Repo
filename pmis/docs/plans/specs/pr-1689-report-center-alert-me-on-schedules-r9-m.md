# Report Center: alert me on schedules (R9, migration 1634)

Spec note for PR #1689, extracted from the diff against its base branch (`feat/report-formats-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: alert me on schedules (R9, migration 1634)
- Base branch: `feat/report-formats-v2`
- Size: 17 files changed, 557 insertions(+), 275 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1634_report_alerts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (96): product, title, choose, none, apply, delete, deleted, save_as, save, saved, date, ack, done, blocked, review, followup, tip, note, search, pick, change, tasks, approved, open, overdue
- ar (96): product, title, choose, none, apply, delete, deleted, save_as, save, saved, date, ack, done, blocked, review, followup, tip, note, search, pick, change, tasks, approved, open, overdue

## Tests added
- report alerts (`apps/api/test/report-schedules.test.ts`)
- the condition compares the metric total; an unknown metric never fires (`apps/api/test/report-schedules.test.ts`)
- saves, shows and clears an alert; refuses a bad one; a not-met alert sends nothing and records the value (`apps/api/test/report-schedules.test.ts`)
- a schedule can carry an alert (send only when a figure crosses a limit) and shows it (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1634_report_alerts/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ReportSchedulePanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
- `db/sql/1634_report_alerts.sql`
Tests:
- `apps/api/test/report-schedules.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-rc-r9-alerts.md`
- `docs/reference/relations-map.md`
