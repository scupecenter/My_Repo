# LI-6 shared Tree primitive + DS-5 sidebar cleanup

Spec note for PR #1004, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LI-6 shared Tree primitive + DS-5 sidebar cleanup
- Base branch: `main`
- Size: 15 files changed, 278 insertions(+), 46 deletions(-)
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
- DS-5: a pinned page is not repeated in Recent, and the star shows on hover only until the page is pinned (`apps/web/src/components/sidebar.test.tsx`)
- DS-5: Recent is one collapsible section that remembers it (`apps/web/src/components/sidebar.test.tsx`)
- Tree primitive (LI-6) (`apps/web/src/components/tree.test.tsx`)
- a toggle reports its state and flips on click (`apps/web/src/components/tree.test.tsx`)
- the arrow towards the end opens and the arrow towards the start closes (`apps/web/src/components/tree.test.tsx`)
- in RTL the keys swap (`apps/web/src/components/tree.test.tsx`)
- the arrow mirrors in RTL and turns down when open, and a group is indented (`apps/web/src/components/tree.test.tsx`)
- NavSection (DS-5) (`apps/web/src/components/tree.test.tsx`)
- collapses, remembers it, and hides its action while closed (`apps/web/src/components/tree.test.tsx`)
- Tree primitive, rest of LI-6 (`apps/web/src/components/tree.test.tsx`)
- the arrow has a 32 px hit area, the tree has role=tree, a count shows and actions are in the row (`apps/web/src/components/tree.test.tsx`)
- the open branches are saved and come back (`apps/web/src/components/tree.test.tsx`)
- NavSection count (`apps/web/src/components/tree.test.tsx`)
- shows the count next to the title (`apps/web/src/components/tree.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/NavSection.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SidebarRecords.tsx`
- `apps/web/src/components/SiteMasterGrid.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/Tree.tsx`
- `apps/web/src/pages/dashboardPsTable.tsx`
- `apps/web/src/pages/settings/studio/StudioTree.tsx`
Tests:
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/components/tree.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-li6-tree-primitive.md`
