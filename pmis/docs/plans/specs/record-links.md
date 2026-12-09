# Record links (FR-2, F2)

Problem: a link between two records lives in five shapes (an id inside a register's JSON, a foreign key, typed text, per-feature link tables, the related panel's own SQL), so no screen can ask "what is this record connected to" in one place.

Design (additive, no permission change):
- `link_types` (migration 0922): code, names EN/AR, from kind, to kind (both in `entity_kinds`), source, active flag, order, version. Seeded with `register_field`. Edited in Settings > Registers > Link types (names, active, order; reason, If-Match, audited). Hidden, never deleted. Further sources are new rows plus their sync, in later changes.
- `record_links`: type, from kind and id, to kind and id, `source_ref` (e.g. `invoices.procurement_record_id`). A derived mirror: written only by `record_links_sync()`, never typed. Backfilled in the migration; kept in step by triggers on `register_records` (insert, data, state, is_current change, delete) and on `register_links` (a declaration edited in Settings). The latest non-voided version of an entity decides. The field in the record stays the truth.
- Read: row-level security shows a row only when the caller can read both ends (`entity_ref` runs as the caller, so the table's own policies apply). `GET /record-links?kind&id` additionally requires the module view right and region of the other end (same rule as the related panel) and counts hidden links without describing them. The anchor record must be readable, else 404.
- No write API: links are still made by editing the field (and its picker, check and enforce switch, untouched).
- Reset: both tables KEEP; deleting a register record removes its links.

Not in this change: other link sources, a UI panel on the record (RelatedRecords adopts the endpoint next), orphan and link on/off consistency data check (the last step of the links program).

Registers adjusted: none. Reuses: register_links (the declarations), entity_kinds / entity_ref (FR-1), the settings write pattern, the data reset plan.
Access: `entity_kinds` and `record_links` are definer-only (no app SELECT); the app role reads them through the `entity_kind_def` and `record_links_raw` doors, and `record_links_of` still keeps only rows whose two ends the caller can read.
