# FT2-15: Unified query

Status: built in this PR (migration 8602, contract 0.15.8602). Source: Claude report 2, item FT2-15.

## What it does
A full screen at `/query` over the same search as Ctrl+K, for the cases where five hits per kind are not enough.
- One text box (2 to 100 characters), kind chips (sites, tasks, registers, documents, meetings, people, contractors, warehouse items, snags, risks, issues, invoices, linked records) and a region list. No kind picked means all.
- The overview shows a few hits per kind with the count. "Show all" opens one kind and reads it page by page ("Load more").
- Each hit opens its record. Matches are highlighted; documents show the passage that matched.
- Export CSV of what is loaded (kind, title, detail, link). Cells that start with `=`, `+`, `-` or `@` are prefixed so a spreadsheet never runs them.
- Recent texts are kept in this browser only. Ctrl+K gets an "Open in Unified query" button that carries the text over.

## Rules
Nothing about visibility changes. Each kind is checked by the server with the same module right and regions as its list screen, and row level security applies beneath. A kind the caller cannot read is left out. The region filter only narrows: the caller's own regions are intersected with the chosen one, so it can never show more. Kinds that have no region (people, contractors, warehouse items) are left out while a region is chosen; global register records stay.

## API (additive on `GET /search`)
`offset` (0 to 5000, exactly one kind in `types`), `region_id`, `limit` up to 50 when one kind is asked (10 otherwise, as before). The answer adds `page_size`, `offset` and `show_snippets`. `truncated` means more rows follow this page. The typo-tolerant fallback runs only on the first page.

## Settings (Settings > Data > System values > Unified query)
`unified_query.page_size` (10 to 50, default 25) and `unified_query.show_snippets` (default on), through the existing catalogue.

## Data
No table. Migration 8602 only adds two rows to `system_values_catalogue()`, patched in place. No grant, role, policy or permission key.

## Not in this slice
Saved queries on the server (the saved views list is tied to a fixed set of list screens and its access function, which this work must not touch) and a menu entry (reached from Ctrl+K and by address).
