# REN-1c: Overdue tasks and SLA lists as scheduled exports (draft)

Spec note for PR #1653, extracted from the diff against its base branch (`spec/expiry-export-hook`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: REN-1c: Overdue tasks and SLA lists as scheduled exports (draft)
- Base branch: `spec/expiry-export-hook`
- Size: 18 files changed, 186 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1604_overdue_sla_export_packs.sql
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
- en (6): overdue_pack, overdue_hint, overdue_xlsx, sla_pack, sla_hint, sla_xlsx
- ar (6): overdue_pack, overdue_hint, overdue_xlsx, sla_pack, sla_hint, sla_xlsx

## Tests added
- offers the Overdue tasks and SLA lists as xlsx schedules and lists them by name (1602) (`apps/web/src/pages/exportSchedules.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1604_overdue_sla_export_packs/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/exports/expiry-pack.service.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/api/src/exports/overdue-pack.service.ts`
- `apps/api/src/exports/sla-pack.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `contracts/openapi.yaml`
- `db/sql/1604_overdue_sla_export_packs.sql`
Tests:
- `apps/api/test/export-schedules.test.ts`
- `apps/web/src/pages/exportSchedules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-overdue-sla-export.md`
- `docs/ops/scheduled-exports.md`
