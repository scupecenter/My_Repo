# DB-M B UI: same-card Flow metrics and Settings controls

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Spec note for PR #1465, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DB-M B UI: same-card Flow metrics and Settings controls
- Base branch: `main`
- Size: 15 files changed, 249 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- dash.flow.settings
- dash.flow.settings_note
- dash.flow.enabled
- dash.flow.weeks
- dash.flow.task_toggle
- common.save

## Strings added (key names)
- en (21): tab, settings, settings_note, enabled, weeks, task_toggle, no_data, wd, samples, mean, disabled, basis, throughput, sites, tasks, week_note, partial, cycle, cycle_note, lead, lead_note
- ar (21): tab, settings, settings_note, enabled, weeks, task_toggle, no_data, wd, samples, mean, disabled, basis, throughput, sites, tasks, week_note, partial, cycle, cycle_note, lead, lead_note

## Tests added
- DB-M same-card metrics view (`apps/web/src/pages/dashboardFlow.integration.test.tsx`)
- starts on the normal pipeline, opens Flow within that card and returns without changing style (`apps/web/src/pages/dashboardFlow.integration.test.tsx`)
- Flow metrics (`apps/web/src/pages/dashboardFlow.test.tsx`)
- starts with sites and toggles to tasks without adding both units (`apps/web/src/pages/dashboardFlow.test.tsx`)
- shows no-data duration rather than zero and labels partial weeks (`apps/web/src/pages/dashboardFlow.test.tsx`)
- honours disabled metrics and the optional task toggle (`apps/web/src/pages/dashboardFlow.test.tsx`)
- Flow Settings (`apps/web/src/pages/settings/FlowSettings.test.tsx`)
- saves through the reason dialog, refetches and keeps version checks (`apps/web/src/pages/settings/FlowSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/dashboardFlow.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardFlow.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/FlowSettings.tsx`
Tests:
- `apps/web/src/pages/dashboardFlow.integration.test.tsx`
- `apps/web/src/pages/dashboardFlow.test.tsx`
- `apps/web/src/pages/settings/FlowSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-dashboard-flow-metrics-ui.md`
- `docs/spec/dashboard-flow-followup.md`

## Done (verified 2026-12-09)

- Same-card Flow metrics view on the dashboard: web pages/dashboardFlow.tsx, api/dashboardFlow.ts
- Flow Settings controls (enabled, weeks, task toggle): web pages/settings/FlowSettings.tsx
- Mocks for dashboard and settings: web mocks/handlers.dashboard.ts
- Tests: dashboardFlow, integration, FlowSettings: files exist
- Docs: fragment and dashboard-flow-followup spec: docs/changelog-fragments/2026-12-01-dashboard-flow-metrics-ui.md; docs/spec/dashboard-flow-followup.md
