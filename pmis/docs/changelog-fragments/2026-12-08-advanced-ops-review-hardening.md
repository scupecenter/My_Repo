## Advanced operations review hardening (migration 9420)

- CAPA save locks the investigation row; document review stamp needs the sites.documents edit right (view alone is not enough); vendor SLA assess takes client measured values only for the party's active rule metrics, 0 to 1000000, late_tasks stays server-side. Tighten only, no grant or permission key.
- `incident_capa_save` reads the investigation row with a `FOR UPDATE` lock, so a CAPA action cannot attach to an investigation that was closed during the save.
- `document_review_stamp` requires the edit permission on `sites.documents` in the region of the file slot in addition to the view permission, so a view-only user cannot place a stamp. The System Admin and global editors are unchanged.
- `vendor_sla_assess` accepts client-measured values only for the party's active rule metrics, and every value is a number between 0 and 1000000; an unknown metric or an out-of-range value is rejected. `late_tasks` stays computed on the server.
- No new table, grant or permission key.
