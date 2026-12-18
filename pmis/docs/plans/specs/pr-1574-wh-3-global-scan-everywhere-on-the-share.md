# WH-3: global Scan everywhere on the shared scanTarget helper (migration 1485, contract 0.15.1485)

Spec note for PR #1574, extracted from the diff against its base branch (`feat/scan-target`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-3: global Scan everywhere on the shared scanTarget helper (migration 1485, contract 0.15.1485)
- Base branch: `feat/scan-target`
- Size: 24 files changed, 1342 insertions(+), 92 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1485_global_scan.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /scan-settings (`apps/api/src/scansettings/scan-settings.controller.ts`)
- GET /settings/scan-everywhere (`apps/api/src/scansettings/scan-settings.controller.ts`)
- PUT /settings/scan-everywhere (`apps/api/src/scansettings/scan-settings.controller.ts`)

## Contract paths added
- /scan-settings
- /settings/scan-everywhere

## Schema models added
- none

## Settings keys referenced
- gscan.settings_title
- gscan.settings_note
- gscan.enabled
- common.save
- settings.audited
- gscan.confirm_note

## Strings added (key names)
- en (220): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title
- ar (220): photo_limits, nearest, nearest_busy, nearest_denied, nearest_none, nearest_note, site_away, title, subtitle, off, offline, stale, no_data, no_rights, pending, queue_title, queue_empty, queued, sync_now, synced, discard, tasks_title, tasks_none, pick_site, snags_title

## Tests added
- WH-3 global scan (`apps/api/test/scan-settings-wiring.test.ts`)
- every SQL door the service calls is defined by a migration (`apps/api/test/scan-settings-wiring.test.ts`)
- every route of the controller is in the contract (`apps/api/test/scan-settings-wiring.test.ts`)
- the classes are registered in the app module (`apps/api/test/scan-settings-wiring.test.ts`)
- the global Scan setting (off by default) (`apps/web/src/pages/globalScan.test.tsx`)
- is off until an admin switches it on with step-up, a reason and the version (`apps/web/src/pages/globalScan.test.tsx`)
- shows the Settings screen under Screens (`apps/web/src/pages/globalScan.test.tsx`)
- the scanned text (`apps/web/src/pages/globalScan.test.tsx`)
- opens only a link of this application, never another site (`apps/web/src/pages/globalScan.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1485_global_scan/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/scansettings/scan-settings.controller.ts`
- `apps/api/src/scansettings/scan-settings.module.ts`
- `apps/api/src/scansettings/scan-settings.service.ts`
- `apps/web/src/api/scanEverywhere.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CommandPalette.tsx`
- `apps/web/src/components/GlobalScanButton.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/ScanEverywhereSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1485_global_scan.sql`
Tests:
- `apps/api/test/scan-settings-wiring.test.ts`
- `apps/web/src/pages/globalScan.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-global-scan.md`
- `docs/ops/global-scan.md`
