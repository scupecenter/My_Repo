# Library side-tree File Explorer view (L-Tree)

Front end only: no migration, no contract change, no grant or permission change. Everything the tree shows is generated from data the page already reads.

## What it is

An optional side-tree "File Explorer" panel on document lists, styled on the GitHub Files panel: a collapsible left tree with expand/collapse, the selected node highlighted, and the content on the right. The tree never replaces the current layouts: the Archive card grid, the faceted table, the Media grid/list/map and the Forms list all stay exactly as they are.

- Selecting a node filters the content (the table or grid) to that branch; the faceted UnifiedFilter, saved views, search and counts keep working on top of the tree selection.
- A quick search box inside the tree ("Go to file" style) matches node names and jumps to or selects the match.
- Full keyboard navigation: arrows move and expand/collapse, Enter selects, typing opens the tree search.
- The panel is resizable (drag the divider) and collapsible to a strip; its width and open state are remembered per user per screen.
- On mobile the panel is a drawer over the content, opened from a button in the toolbar.

## Where the tree comes from

- Archive: document type > region > site, from the archive groups and rows the page already loads; the node counts reuse the existing approved/waiting/missing counts.
- Media: site > date (year, then month), from the media items already listed.
- Forms: stream > form, from the library forms list.
- Site documents: document type > status, from the site documents list.

No new endpoint in batch 1: each tree is built on the client from the list payload. If a list outgrows that, a grouped-counts endpoint is a later batch and its own spec.

## Settings

Settings > Screens gains one entry per screen that hosts a tree (Archive, Media, Forms, Site documents), switching the tree on for that screen. Default ON (the feature is explicitly approved); a user can always collapse the panel, and the collapsed state persists. No permission or security change: the tree shows only nodes whose records the caller may already read, and filtering is a view of the same rows.

## Inventory (apply / skip)

- Library > Archive: APPLY (batch 1). Two-level card grid + faceted table today; the tree (document type > region > site) filters the table, the card grid stays.
- Library > Media: APPLY (batch 1). Tree site > date filters the current grid/list; the map mode stays map-only (skip the tree while the map is shown: a geographic view, not a list).
- Library > Forms: APPLY (batch 2). Stream > form tree filters the forms list.
- Site > Documents tab: APPLY (batch 2). Document type > status tree filters the tab's table.
- Task drawer documents and register record documents (DocumentsPanel): SKIP. Per-record slot lists are short and flat; a tree adds nothing.
- Exports centre: SKIP. The master export dialog is a management screen, not a browsing list.
- Register lists on StandardTable: SKIP. Flat tables already faceted by UnifiedFilter; a tree would duplicate the faceted filter. The build reuses the StandardTable/FR-12 chain components wherever a tree sits next to a table, so nothing is duplicated.

## Rollout

Batch 1: Archive and Media. Batch 2: Forms and Site documents. Each batch is its own PR with its vitest + Playwright EN/AR specs.

## Tests

Per batch: tree render, expand/collapse, node select filters the table (counts match), tree search, keyboard navigation, resize/collapse persistence, mobile drawer; EN and AR.
