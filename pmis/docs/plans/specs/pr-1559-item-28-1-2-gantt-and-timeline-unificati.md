# Item 28 (1/2): Gantt and timeline unification - critical stages, dismantle Gantt, source links, SLA suggested bar, working-day slack

Spec note for PR #1559, extracted from the diff against its base branch (`eng11`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 28 (1/2): Gantt and timeline unification - critical stages, dismantle Gantt, source links, SLA suggested bar, working-day slack
- Base branch: `eng11`
- Size: 15 files changed, 300 insertions(+), 20 deletions(-)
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
- none

## Strings added (key names)
- en (4): dismantle_gantt, sla_hint, slack, critical_stage
- ar (4): dismantle_gantt, sla_hint, slack, critical_stage

## Tests added
- draws a Gantt bar per record that has work dates, with the RFD diamond and today, and skips records without dates (`apps/web/src/components/SiteDismantle.test.tsx`)
- SiteGantt with the task graph (item 28) (`apps/web/src/components/SiteGantt.test.tsx`)
- rolls the task graph up to stages: the network follows the real edges and marks the critical stages (`apps/web/src/components/SiteGantt.test.tsx`)
- draws a dashed suggested bar from the SLA days, never written (item 28) (`apps/web/src/components/SiteTaskGantt.test.tsx`)
- links a task bar to the register record it reads from (item 28) (`apps/web/src/components/SiteTaskGantt.test.tsx`)
- slack counts working days only: Friday and Saturday are the weekend (item 28) (`apps/web/src/lib/criticalPath.test.ts`)
- rollUpStageEdges (item 28) (`apps/web/src/lib/criticalPath.test.ts`)
- maps task edges to one stage edge per stage pair, keeping first-seen order (`apps/web/src/lib/criticalPath.test.ts`)
- drops same-stage and unknown-task edges (`apps/web/src/lib/criticalPath.test.ts`)
- criticalStages (item 28) (`apps/web/src/lib/criticalPath.test.ts`)
- marks the stages a critical cross-stage edge touches (`apps/web/src/lib/criticalPath.test.ts`)
- marks nothing on a cycle (`apps/web/src/lib/criticalPath.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/SiteDismantle.tsx`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteNetwork.tsx`
- `apps/web/src/components/SiteTaskGantt.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/criticalPath.ts`
- `apps/web/src/mocks/handlers.sites.ts`
Tests:
- `apps/web/src/components/SiteDismantle.test.tsx`
- `apps/web/src/components/SiteGantt.test.tsx`
- `apps/web/src/components/SiteTaskGantt.test.tsx`
- `apps/web/src/lib/criticalPath.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-gantt-timeline-unification.md`
- `docs/specs/register-record-dependencies.md`
