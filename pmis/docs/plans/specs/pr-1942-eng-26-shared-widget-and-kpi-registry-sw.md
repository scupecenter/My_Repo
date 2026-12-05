# ENG-26: shared widget and KPI registry (switch off by default)

Spec note for PR #1942, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-26: shared widget and KPI registry (switch off by default)
- Base branch: `main`
- Size: 28 files changed, 1166 insertions(+), 234 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3090_widget_registry.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /widget-registry (`apps/api/src/dashboard/widget-registry.controller.ts`)
- PUT /settings/widget-registry (`apps/api/src/dashboard/widget-registry.controller.ts`)

## Contract paths added
- /widget-registry
- /settings/widget-registry

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (9): partial_credit_turn_off, widget_registry_title, widget_registry_note, widget_registry_on, widget_registry_off, widget_registry_turn_on, widget_registry_turn_off, widget_registry_count, widget_registry_where
- ar (9): partial_credit_turn_off, widget_registry_title, widget_registry_note, widget_registry_on, widget_registry_off, widget_registry_turn_on, widget_registry_turn_off, widget_registry_count, widget_registry_where

## Tests added
- widget registry (migration 3090) (`apps/api/test/widget-registry.test.ts`)
- is off by default, lists every surface, switches for a System Admin only with reason and If-Match, and audits (`apps/api/test/widget-registry.test.ts`)
- widget registry engine (`apps/web/src/lib/widgetRegistry.test.ts`)
- OFF or not loaded: the list is returned unchanged (same reference) (`apps/web/src/lib/widgetRegistry.test.ts`)
- ON: registry order for known items, unknown kept after, nothing dropped or added (`apps/web/src/lib/widgetRegistry.test.ts`)
- ON: another surface's entries do not apply (`apps/web/src/lib/widgetRegistry.test.ts`)
- labels: fallback when OFF, language-aware when ON (`apps/web/src/lib/widgetRegistry.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3090_widget_registry/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/widget-registry.controller.ts`
- `apps/api/src/dashboard/widget-registry.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/widgetRegistry.ts`
- `apps/web/src/components/HubWidget.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/widgetRegistry.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/DataHub.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/dashboardKpis.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3090_widget_registry.sql`
Tests:
- `apps/api/test/widget-registry.test.ts`
- `apps/web/src/components/hubWidget.test.tsx`
- `apps/web/src/lib/widgetRegistry.test.ts`
- `apps/web/src/pages/dashboardKpis.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-widget-kpi-registry.md`
- `docs/ops/widget-kpi-registry.md`
- `docs/spec/widget-kpi-registry.md`
