# L-Tree batch 1a: side tree for the Archive list

Spec note for PR #1431, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-Tree batch 1a: side tree for the Archive list
- Base branch: `main`
- Size: 9 files changed, 361 insertions(+), 4 deletions(-)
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
- en (0): none
- ar (0): none

## Tests added
- L-Tree: the archive side tree filters the list (${locale}) (`apps/web/e2e/library-tree.spec.ts`)
- SideTree (`apps/web/src/components/SideTree.test.tsx`)
- a click expands a branch and selects it; All clears the selection (`apps/web/src/components/SideTree.test.tsx`)
- the search box filters the tree and keeps the matching paths open (`apps/web/src/components/SideTree.test.tsx`)
- the arrows move and open, Enter selects (`apps/web/src/components/SideTree.test.tsx`)
- collapses to a button and reopens, remembered per user (`apps/web/src/components/SideTree.test.tsx`)
- the Archive side tree (`apps/web/src/pages/libraryTree.test.tsx`)
- lists the document types and, under the open one, region > site with counts (`apps/web/src/pages/libraryTree.test.tsx`)
- a site node filters the list to that site; All clears (`apps/web/src/pages/libraryTree.test.tsx`)
- a region node filters through the unified filter (`apps/web/src/pages/libraryTree.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/SideTree.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/library/Archive.tsx`
Tests:
- `apps/web/e2e/library-tree.spec.ts`
- `apps/web/src/components/SideTree.test.tsx`
- `apps/web/src/pages/libraryTree.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-library-tree-archive.md`
