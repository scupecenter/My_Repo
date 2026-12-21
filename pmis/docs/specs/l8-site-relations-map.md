# L8: relations map of a site

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Read only. Migration 0859 (mirror `db/sql/859_site_relations_map.sql`), contract 0.15.859, stacked on #445 (the Linked records tab).

- What: `site_relations_map(site)` and `GET /registers/site-relations/{site_id}`. Nodes are the registers with records at the site; edges are the active declared links (`register_links`) with exact counts: records holding a link, resolved, broken.
- Mechanism reused: `register_links`, `register_link_pairs()`, the orphan logic of `register_link_orphans` (a link is broken when the id is not a current record of the target), the region rule of `site_linked_records`.
- Web: `SiteRelationsMap` at the top of the site Linked records tab; a broken count links to Settings > Registers > Links.
- Rights: SECURITY INVOKER, the register view and region rule as the lists. No grant, role or permission change, no new table (so no reset-plan change).
- Excluded: a company map (the company page has no site scope; follow-up), a drawn graph (a list keeps it readable on a phone), export (display only).
