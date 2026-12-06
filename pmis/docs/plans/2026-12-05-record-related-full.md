# record_related(): the full link surface (G-B16) — records review 2026-12-05

Migration 4147, mirror `db/sql/4147_record_related_full.sql`. The Related panel read `register_link_pairs()` only; the 8 table links (1088/1089) and the optical-fiber PR set (`hlc_pr_links`) never appeared.

- **Table links**: new definer door `record_related_table_links(text, jsonb)` (the app role has no SELECT on `register_table_links`). Region rule for clusters and document slots; the Contractors view for contacts, as `table_link_options`. Items carry `state: ''` and `href`: the document route for a slot, null (no link) for a cluster or contact.
- **HLC PR set**: `record_related` gains both directions — an HLC record lists its PR set (direction `to`, field `hlc_pr_links`), an order lists the HLC records that cover it (direction `from`). `hlc_pr_links` is already readable by the app role (0062).
- The function is written whole: the nine hand-coded pairs plus the `register_link_pairs()` union (the 0408 in-place patch, now written in) — a future link lands without another patch.
- **Web**: `RelatedRecords.tsx` links an item to `href` when the key is present, shows plain text when it is null; register groups are unchanged. Contract: optional nullable `href` on `RelatedRecordGroup.items` (0.15.4992). Group labels `related.register.{hlc,cluster,company_contact,document_slot}` EN/AR.

No table, no grant change on any table, no permission or role change.
