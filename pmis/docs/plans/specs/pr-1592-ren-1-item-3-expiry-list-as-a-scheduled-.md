# REN-1 item 3: Expiry list as a scheduled export (pack expiry, migration 1536)

Spec note for PR #1592, extracted from the diff against its base branch (`spec/expiry-list`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: REN-1 item 3: Expiry list as a scheduled export (pack expiry, migration 1536)
- Base branch: `spec/expiry-list`
- Size: 28 files changed, 382 insertions(+), 38 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1501_status_update_teams_list.sql, 1536_expiry_export_pack.sql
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
- en (3): expiry_pack, expiry_hint, expiry_xlsx
- ar (3): expiry_pack, expiry_hint, expiry_xlsx

## Tests added
- an Expiry list schedule is saved alone and xlsx only (1536) (`apps/api/test/export-schedules.test.ts`)
- the team is the StatusUpdateTeam list (1424, audit B7): a list-added team posts; a deactivated team is refused but stays filterable (`apps/api/test/x-status.test.ts`)
- status updates: the team select reads the Settings list (${locale}) (`apps/web/e2e/status-update-teams.spec.ts`)
- offers the Expiry list as an xlsx schedule and lists it by name (1536) (`apps/web/src/pages/exportSchedules.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1501_status_update_teams_list/migration.sql`
- `apps/api/prisma/migrations/1536_expiry_export_pack/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/dashboard-alerts-strip.service.ts`
- `apps/api/src/exports/expiry-pack.service.ts`
- `apps/api/src/exports/export-schedules.service.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.lists.ts`
- `apps/web/src/pages/StatusUpdates.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `contracts/openapi.yaml`
- `db/sql/1501_status_update_teams_list.sql`
- `db/sql/1536_expiry_export_pack.sql`
Tests:
- `apps/api/test/export-schedules.test.ts`
- `apps/api/test/x-status.test.ts`
- `apps/web/e2e/status-update-teams.spec.ts`
- `apps/web/src/pages/exportSchedules.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-expiry-export.md`
- `docs/changelog-fragments/2026-12-01-status-update-teams-list.md`
- `docs/customer/README.md`
- `docs/ops/scheduled-exports.md`
