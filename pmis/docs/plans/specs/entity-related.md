# Related records of a site, company, task, snag, document and warehouse item (relations item 1)

Status (checked against main 2026-12-04): built, code found: `apps/api/src/relations/entity-related.service.ts`, `apps/web/src/components/RelatedRecords.tsx`.

Contract 0.15.904. No migration, no table, no grant change.

## What it does
`GET /entities/{kind}/{id}/related` lists what is linked to one record, read from the foreign keys already in the schema (see `docs/reference/relations-map.md`). The web shows it as a Related records panel on the Site page, the Company page and the task drawer. It reuses the layout, wording keys and the `/registers/:key?record=` links of the register panel (`RelatedRecords.tsx`, `record_related()`); that reader and its security behaviour are unchanged.

## Access
- The record itself must be visible: the module view right and its region (404 otherwise, a hidden record looks like a missing one). Site, task and document use Sites, snag uses Quality, company uses Contractors or Procurement, warehouse item uses Warehouse.
- Each group is checked again with the view right and regions of its own module (a register group uses the module of that register). A group the caller may not read is left out whole, count included, so no id, title or number of it is sent. Register rows are also filtered by row-level security.
- Reads at most 200 rows per connection. `truncated` is true when the cap was hit, and `count` is then a lower bound. Each group lists its first 5 items.

## Settings
None needed: the panel is read only and hides itself when empty. Nothing is stored.

## Tests
`apps/api/test/entity-related-rules.test.ts` (region rules, groups left out, counts) and `EntityRelated.test.tsx`.

## Screens
Site page, Company page and task drawer show the panel inline (hidden when empty). Snag cards, document rows (Site > Documents) and warehouse item rows get a Related button that opens the same list in a dialog; it reads only when opened.

## Not in this change
Grouped counts in lists and the other items of the program.

## Batch 2 (L-A1): the panel in the remaining places

Status: built (2026-12-02). The two APPLY placements below are in the code; the SKIP rows stay skipped.

Agreed 2026-11-29: the Related records panel everywhere the six kinds appear, not only where batch 1 placed it. Same endpoint (`GET /entities/{kind}/{id}/related`), same `EntityRelated` component, same security behaviour (a group the caller may not read is left out whole, counts included). Read only; no migration, no contract change.

### Inventory (apply / skip)

- Site page, Company page, task drawer, snag cards, Site > Documents rows, warehouse item rows: already placed in batch 1, unchanged.
- Library > Archive document rows: APPLY. A document row is the document kind; the row gains the same Related button that opens the same dialog (reads only when opened).
- Approvals detail panel: APPLY. The detail renders the task inline without the task drawer, so the panel is unreachable there today; the detail gains the inline `EntityRelated` (task kind), hidden when empty.
- Sites list rows: SKIP. The row opens the Site page, which hosts the panel inline; no second surface.
- Companies list rows: SKIP. The row opens the Company page, which hosts the panel inline.
- My Work rows: SKIP. The row opens the task drawer, which hosts the panel inline.
- Global search results: SKIP. A result opens the record's own page or drawer, all of which carry the panel.
- Media items: SKIP. A media file is not one of the six kinds; the reader has no media target.

### Settings

None new: the placements ride the existing per-screen settings of their page (Settings > Screens) and the panel hides itself when empty, as in batch 1.

### Tests

`relatedPlacements.test.tsx` covers the two new placements: the Library Archive row button reads nothing until opened and then lists the document groups; the Approvals detail shows the task panel and hides it when nothing is linked. `EntityRelated.test.tsx` is unchanged.
