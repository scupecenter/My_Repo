# WH-29: Automation overview and skipped-export notices

Spec note for PR #1609, extracted from the diff against its base branch (`eng4-daily-plan-pm-auto`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-29: Automation overview and skipped-export notices
- Base branch: `eng4-daily-plan-pm-auto`
- Size: 37 files changed, 1422 insertions(+), 68 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1514_export_skip_notify.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /skip-notify (`apps/api/src/exports/exports.controller.ts`)
- GET / (`apps/api/src/settings/automation-overview.controller.ts`)
- GET / (`apps/api/src/settings/recently-removed.controller.ts`)

## Contract paths added
- /exports/skip-notify
- /settings/automation-overview
- /settings/recently-removed

## Schema models added
- none

## Settings keys referenced
- admin.settings
- export.unattended
- export.skip_notify
- dashboard.snapshot
- pm.auto
- pm.auto_notify
- daily_plan.copy_previous
- tick.daily_digest
- settings.section_alerts_automation_overview

## Strings added (key names)
- en (178): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title
- ar (178): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title

## Tests added
- WH-29 comment-search widening (0.15.1516) (`apps/web/src/components/CommandPalette.test.tsx`)
- finds a status update by its summary and a meeting decision with a deep link (`apps/web/src/components/CommandPalette.test.tsx`)
- shows the skip-notices switch (off by default) and turns it on with a reason (`apps/web/src/pages/exportSchedules.test.tsx`)
- Settings, Recycle bin, Recently removed (0.15.1515) (`apps/web/src/pages/recycleBin.test.tsx`)
- shows the read-only Recently removed index (`apps/web/src/pages/recycleBin.test.tsx`)
- Settings, automation overview (`apps/web/src/pages/settings/automationOverview.test.tsx`)
- lists every automatic switch with its state, last run and owning screen (`apps/web/src/pages/settings/automationOverview.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1514_export_skip_notify/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/exports/export-schedules.service.ts`
- `apps/api/src/exports/exports.controller.ts`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/settings/automation-overview.controller.ts`
- `apps/api/src/settings/automation-overview.service.ts`
- `apps/api/src/settings/recently-removed.controller.ts`
- `apps/api/src/settings/recently-removed.service.ts`
- `apps/web/src/api/automationOverview.ts`
- `apps/web/src/api/exportSchedules.ts`
- `apps/web/src/api/recentlyRemoved.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/search.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.search.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/StatusUpdates.tsx`
- `apps/web/src/pages/settings/AutomationOverview.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1514_export_skip_notify.sql`
Tests:
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
- `apps/web/src/pages/settings/automationOverview.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-automation-overview.md`
- `docs/ops/automation-overview.md`
- `docs/reference/relations-map.md`
