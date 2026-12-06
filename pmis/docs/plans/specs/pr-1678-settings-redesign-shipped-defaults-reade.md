# Settings redesign: shipped-defaults reader, migration 1624 (re-land of the unique part of #1395)

Spec note for PR #1678, extracted from the diff against its base branch (`sr/phase6-layout`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings redesign: shipped-defaults reader, migration 1624 (re-land of the unique part of #1395)
- Base branch: `sr/phase6-layout`
- Size: 17 files changed, 368 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1624_settings_defaults.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET / (`apps/api/src/settings/settings-defaults.controller.ts`)

## Contract paths added
- /settings/defaults

## Schema models added
- none

## Settings keys referenced
- admin.settings
- dashboard.settings
- dashboard.health_bands
- dashboard.snapshot_weekday
- dashboard.forecast_window_weeks
- dashboard.progress_rag
- dashboard.forecast_method
- dashboard.custom_widgets
- dashboard.exclude_overrides
- dashboard.curve_source
- dashboard.target_policy
- dashboard.finance_readers
- dashboard.goals
- table.display
- nav.layout
- daily_plan.settings
- daily_plan.settings.discipline_view
- pm.schedules
- ui.login_page
- ui.features
- notifications.policy
- comments.threads
- mail.notification_kinds
- mail.policy
- mail.retention_days
- integrations.outbound_enabled
- access_request.texts
- workflow.structural_freeze
- tasks.idle_alert
- kanban.wip_limits
- and 25 more

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- settings defaults (contract 0.15.1624) (`apps/api/test/settings-defaults.test.ts`)
- lists a setting after its first save with the shipped value, and flags it changed or back at its default (`apps/api/test/settings-defaults.test.ts`)
- is refused without the Settings screen right (`apps/api/test/settings-defaults.test.ts`)
- changed sections from the server defaults (`apps/web/src/pages/settings/settingsSaveBar.test.tsx`)
- a section is changed when one of its setting keys is reported changed (`apps/web/src/pages/settings/settingsSaveBar.test.tsx`)
- every section named in the key table exists (`apps/web/src/pages/settings/settingsSaveBar.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1624_settings_defaults/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/settings-defaults.controller.ts`
- `apps/api/src/settings/settings-defaults.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settingsDefaults.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/SettingsGroupPage.tsx`
- `apps/web/src/pages/settings/SettingsSidebar.tsx`
- `apps/web/src/pages/settings/settingsDefaults.ts`
- `contracts/openapi.yaml`
- `db/sql/1624_settings_defaults.sql`
Tests:
- `apps/api/test/settings-defaults.test.ts`
- `apps/web/src/pages/settings/settingsSaveBar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-defaults.md`
- `docs/reference/settings-ui-coverage.md`
