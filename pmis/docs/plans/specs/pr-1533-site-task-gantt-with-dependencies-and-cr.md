# Site task Gantt with dependencies and critical path (ENG-11)

Spec note for PR #1533, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Site task Gantt with dependencies and critical path (ENG-11)
- Base branch: `main`
- Size: 31 files changed, 836 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1458_site_gantt_tasks.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /:id/task-edges (`apps/api/src/sites/sites.controller.ts`)

## Contract paths added
- /sites/{site_id}/task-edges

## Schema models added
- none

## Settings keys referenced
- common.loading
- ui.sg_title
- ui.sg_note
- ui.sg_tasks
- ui.sg_critical
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (15): empty, cycle, error, legend, critical, critical_hint, critical_note, slack, view_tasks, network_legend, dep_conflict, sg_title, sg_note, sg_tasks, sg_critical
- ar (15): empty, cycle, error, legend, critical, critical_hint, critical_note, slack, view_tasks, network_legend, dep_conflict, sg_title, sg_note, sg_tasks, sg_critical

## Tests added
- GET /sites/{id}/task-edges (`apps/api/test/site-task-edges.test.ts`)
- returns an edge only when both tasks are on the site and live, and writes nothing (`apps/api/test/site-task-edges.test.ts`)
- is 404 for an unknown site and for a bad id (`apps/api/test/site-task-edges.test.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/site-task-gantt.spec.ts`)
- off by default, switched on in Settings, draws the task bars and marks the critical path (`apps/web/e2e/site-task-gantt.spec.ts`)
- SiteTaskGantt (ENG-11) (`apps/web/src/components/SiteTaskGantt.test.tsx`)
- draws a bar per task and a line from each predecessor, with the today line (`apps/web/src/components/SiteTaskGantt.test.tsx`)
- the Critical path switch marks the chain, and is absent when the setting leaves it out (`apps/web/src/components/SiteTaskGantt.test.tsx`)
- criticalPath (`apps/web/src/lib/criticalPath.test.ts`)
- a chain is all critical with zero slack (`apps/web/src/lib/criticalPath.test.ts`)
- a shorter parallel branch has slack equal to the gap (`apps/web/src/lib/criticalPath.test.ts`)
- ties are all critical (`apps/web/src/lib/criticalPath.test.ts`)
- a successor dated before its predecessor ends is a conflict and is left out of the slack (`apps/web/src/lib/criticalPath.test.ts`)
- a start missing is taken from the predecessors, an end missing drops the task (`apps/web/src/lib/criticalPath.test.ts`)
- a cycle returns no path instead of looping (`apps/web/src/lib/criticalPath.test.ts`)
- no tasks is empty (`apps/web/src/lib/criticalPath.test.ts`)
- Settings > Screens > Tables > Site task Gantt (0.15.1458) (`apps/web/src/pages/settings/SiteGanttSettings.test.tsx`)
- is off by default; the admin turns it on with a reason (`apps/web/src/pages/settings/SiteGanttSettings.test.tsx`)
- is read only for a user who cannot edit display defaults (`apps/web/src/pages/settings/SiteGanttSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1458_site_gantt_tasks/migration.sql`
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/uiSiteGantt.ts`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteTaskGantt.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/criticalPath.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.sites.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SiteGanttSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1458_site_gantt_tasks.sql`
Tests:
- `apps/api/test/site-task-edges.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/site-task-gantt.spec.ts`
- `apps/web/src/components/SiteTaskGantt.test.tsx`
- `apps/web/src/lib/criticalPath.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/SiteGanttSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-site-task-gantt.md`
- `docs/customer/gantt-timeline-plan.md`
