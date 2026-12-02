# Relations map: table links and entity links as edges (gap 9 of the 2026-12-02 review)

Approved by Ahmed 2026-12-02 (Q1). Read only. Migration 3731 (mirror `db/sql/3731_site_relations_table_edges.sql`), contract bullet 0.15.3731 (no change to the `version:` line).

- Problem: the L8 map of a site drew `register_links` only, so a field typed through `register_table_links` (cluster, company contact, site document, task, gate) or through the `warehouse_item` field type was a value the map could not show or count as broken.
- What: `site_relations_map(site)` is replaced (every existing edge keeps its fields and gains `kind: 'register'`). A new function `site_relations_table_edges(site)` returns the extra edges: `kind` `table` or `item`, `to` the source key, `to_name_en` / `to_name_ar`, and `rows`, `resolved`, `broken` counted like a register link. A broken value is one the source does not hold, an inactive row, or a row the caller cannot see. Edges with no row at the site are left out.
- Reused: `register_table_links` (1088/1089), `register_fields` of type `warehouse_item`, the counting and the region rule of 0859, `SiteRelationsMap` web component (names fall back to the register name as before).
- Rights: the new function is SECURITY DEFINER (the sources are read by the definer, as in `table_link_options`), needs a signed-in actor, applies the register view and region rule of the caller to the source records, and returns counts only. EXECUTE to pmis_app (convention). No table, no key, no permission or visibility change, no reset-plan change.
- Not covered: fields of type `user`, `external_team` and `site` (the people and companies lists have their own screens); an edge is not drawn when no record of the site holds the field.
