# Related records of a site, company, task, snag, document and warehouse item (relations item 1)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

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

## Done (verified 2026-12-09)

- GET /entities/{kind}/{id}/related reading the existing foreign keys: apps/api/src/relations/entity-related.service.ts.
- Per-group right and region checks with whole-group omission and the 200-row cap: apps/api/src/relations/entity-related.service.ts and apps/api/test/entity-related-rules.test.ts.
- Related records panel on the site page, the company page and the task drawer, hidden when empty: apps/web/src/components/RelatedRecords.tsx.
- Related button on snag cards, document rows and warehouse item rows, reading only when opened: apps/web/src/components/RelatedRecords.tsx.
- Tests: apps/api/test/entity-related-rules.test.ts and the web panel test.
