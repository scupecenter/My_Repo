# L-Tree: the Library side tree (as-built)

As-built record of the L-Tree pull requests (#1431 batch 1a, #1432 batch 1b, #1437 batch 1c, #1438 batch 2), written from the code at their heads.

## The component

`apps/web/src/components/SideTree.tsx`: a side tree in the style of a file panel. It collapses to a button, resizes by drag, has a quick search inside the tree that opens the matching paths, arrow/Enter keyboard navigation and a mobile drawer. Open state, width and expanded nodes are remembered per user in localStorage. Nodes come from data the page already has; no new endpoint exists for the tree. Display only: the tree shows only rows the caller may already read.

## Per screen

- **Archive list** (`pages/library/Archive.tsx`, batch 1a): nodes are document types from the Archive cards, then regions and sites from the rows of the open type. A site node filters through the `site` parameter, a region node through the unified filter.
- **Media gallery** (`pages/library/Media.tsx`, batch 1b): site > year > month, built on the client from the items already listed. A site filters through the existing `site_id` parameter of `GET /media/items` (wired into the web `MediaFilter`), a year or month through `uploaded_from`/`uploaded_to`; All clears. The map mode stays map-only (no tree). UnifiedFilter, saved views, compare and export keep working.
- **Forms list** (`pages/library/Forms.tsx`, batch 2): stream > form, where a stream is an Archive group (the same `/library/archive` read) and a form belongs to the stream of the document type it produces; a node sets the `stream`/`f` URL parameters the list already filters by.
- **Site Documents tab** (`components/SiteDocuments.tsx`, batch 2): document type > status, from the same `/documents` read without the type and status filters; a node sets the existing filters.

## The switch (batch 1c, migration 1371, contract 0.15.1371)

The tree is switchable per screen in Settings > Screens > Interface: `ui.features` section `tree` with `archive`, `media`, `forms`, `site_documents` (booleans, default on), through `db/sql/1371_ui_tree.sql`, an in-place idempotent patch of `ui_features_seed()` and `ui_features_validate(jsonb)` in the style of 1075. The pages read it through `api/uiTree.ts` (`useUiTree`, seed fills). Settings card `pages/settings/TreeSettings.tsx`; validation cases in `test/ui-features.test.ts`.

## Notes

- Batches 1a, 1b and 2 are front end only: no migration, no contract change. Batch 1c carries the only migration.
- The branches stack as b1b < b1c < b2 with b1 in parallel; this document lives on the b2 branch, which contains the complete feature.
