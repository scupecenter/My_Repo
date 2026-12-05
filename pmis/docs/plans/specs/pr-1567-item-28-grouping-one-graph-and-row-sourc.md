# Item 28 grouping: one graph and row source for the site timeline (stages 1-2) + stage 3 spec

Spec note for PR #1567, extracted from the diff against its base branch (`item28`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Item 28 grouping: one graph and row source for the site timeline (stages 1-2) + stage 3 spec
- Base branch: `item28`
- Size: 10 files changed, 137 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- taskGraph (item 28, the one grouping mechanism) (`apps/web/src/lib/criticalPath.test.ts`)
- builds the stage map and nodes from the live tasks only, and rolls the edges and the critical stages up once (`apps/web/src/lib/criticalPath.test.ts`)
- two layouts over the same grid read the same graph (`apps/web/src/lib/criticalPath.test.ts`)
- orderByStages (item 28, one row source) (`apps/web/src/lib/gantt.test.ts`)
- orders the rows by the grid stages and keeps unknown rows at the end in their own order (`apps/web/src/lib/gantt.test.ts`)

## Files
Code:
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/components/SiteTaskGantt.tsx`
- `apps/web/src/lib/criticalPath.ts`
- `apps/web/src/lib/gantt.ts`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/lib/criticalPath.test.ts`
- `apps/web/src/lib/gantt.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-item28-grouping-graph.md`
- `docs/specs/gantt-grouping-consolidation.md`
- `docs/specs/register-record-dependencies.md`
