# L-Tree batch 2: side tree for Forms and the site's Documents tab

Spec note for PR #1438, extracted from the diff against its base branch (`feat/library-tree-b1c`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: L-Tree batch 2: side tree for Forms and the site's Documents tab
- Base branch: `feat/library-tree-b1c`
- Size: 9 files changed, 251 insertions(+), 6 deletions(-)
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
- L-Tree: the forms side tree picks a stream or a form (${locale}) (`apps/web/e2e/library-tree-b2.spec.ts`)
- L-Tree: the site documents side tree narrows by document type (${locale}) (`apps/web/e2e/library-tree-b2.spec.ts`)
- Library > Forms side tree (`apps/web/src/pages/libraryTreeB2.test.tsx`)
- lists stream > form with counts; a stream narrows to its forms, a form node picks the form, All clears (`apps/web/src/pages/libraryTreeB2.test.tsx`)
- stays hidden when the Forms switch of Settings > Screens is off (`apps/web/src/pages/libraryTreeB2.test.tsx`)
- Site Documents side tree (`apps/web/src/pages/libraryTreeB2.test.tsx`)
- lists document type > status with counts; a type narrows the list, All clears (`apps/web/src/pages/libraryTreeB2.test.tsx`)
- stays hidden when the Site documents switch of Settings > Screens is off (`apps/web/src/pages/libraryTreeB2.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/pages/library/Forms.tsx`
Tests:
- `apps/web/e2e/library-tree-b2.spec.ts`
- `apps/web/src/pages/libraryTreeB2.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-library-tree-b2.md`
- `docs/customer/library_tree_settings.md`
