# L3: link health panel

Read only. Migration 8019 (mirror `db/sql/8019_link_health.sql`), contract 0.15.8019.

- What: `register_link_health(limit)` and `GET /registers/links/health` (System Admin). Per declared link: rows, with value, broken, empty, and up to 20 example records of each.
- Mechanism reused: `register_links`, the orphan rule of `register_link_orphans` (#567), the Settings links catalogue panel (#512 area).
- Web: `LinkHealthPanel` above the links catalogue in Settings > Registers > Links. A broken record opens in its register in one click; the fix is the record form (versioned, audited). A bulk clear of ids is not offered, so no data is changed without a reason and a version.
- Rights: no grant, role or permission change; no new table, so no reset-plan change.
- Excluded: company-level health (follows with the company map), export, alert (the weekly `link_orphans` alert already exists).
