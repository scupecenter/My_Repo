# Spec: shared person filter (item 30.5)

## Goal
One shared person filter across the people-centric list views: holder workload now, capacity and
crews when those surfaces land.

## Findings while locating the surfaces
- Holder workload: the X5 table in apps/web/src/pages/Workload.tsx (open/late tasks per holder).
- Capacity: exists only on unmerged branches (feat/capacity-plan, feat/workload-capacity) and its
  rows are skill x region, not people - no person filter applies to the grid as built there.
- Crews: no crews surface exists on main or on any current branch.

## Behaviour
- components/PersonFilter.tsx: select of the people in the rows on screen (deduped by id),
  "All people" (workload.all_people, EN/AR) by default; the choice is kept in the URL as ?person=.
- Workload page: the filter sits in the toolbar beside the region filter and narrows the holder
  table client-side; options always come from the unfiltered query (cached, one fetch).

## Tests
- apps/web/src/pages/phase4b.test.tsx: filter narrows to one person's rows and clears back.
- apps/web/e2e/workload-person-filter.spec.ts: EN and AR.

## Rollout
No switch, no migration, no server change. The filter is inert until a person is picked.
