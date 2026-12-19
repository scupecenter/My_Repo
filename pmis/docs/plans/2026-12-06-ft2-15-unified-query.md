# Plan: FT2-15 Unified query

Spec: `docs/specs/ft2-15-unified-query.md`. Contract 0.15.8602, migration 8602 (mirror `db/sql/8602_unified_query_values.sql`).

1. Migration 8602: two rows in `system_values_catalogue()`, patched in place.
2. `search.service.ts`: `offset`, `region_id`, limit 50 for one kind, `page_size` and `show_snippets` in the answer; every group query pages with `OFFSET`; one helper narrows the caller's regions.
3. Contract: parameters, response fields, history line; `schema.d.ts` regenerated.
4. Web: `pages/UnifiedQuery.tsx`, hooks in `api/search.ts`, route `/query`, page title, Ctrl+K button, System values card, MSW handler, English and Arabic text.
5. Tests: `unified-query.rules.test.ts` (mirror, no table or grant, every query paged), `search.test.ts` (paging, limits, region), `UnifiedQuery.test.tsx`.

## Data reset
No new table, so no data-reset row. The two settings keys live in `settings`.
