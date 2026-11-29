# Link events in History (LH-17, R3-32)

Problem: making or removing a link between two records showed in the History of the record that holds the link field (as a field change) but not in the History of the record on the other end, and a link made by any other source would show nowhere.

Design (migration 1191, additive, no permission change):
- `record_links_sync()` is now a diff: it deletes only the links no longer wanted and inserts only new ones (`record_links_wanted()` is the select it used before). An unchanged link is never touched, so no false event.
- `record_link_audit()` (AFTER INSERT / DELETE on `record_links`) writes `record_link_added` / `record_link_removed` through `log_audit_write` for BOTH ends: entity type = the kind of that end, entity id = its id, field `link`, value `"<other record label> (<link type>, outgoing|incoming)"`. The existing audit trigger turns it into a field change, so the History tabs (Activity list and field diff) show it with who, when, and the old and new value. Same reader rule as every field change: only people who may read the Audit Log.
- Skipped without a signed-in actor and while seeding (migrations, backfill, data reset).
- Web: History shows the field as "Link" (EN) / "رابط" (AR); nothing else changes.

Rollout: applies to every link in `record_links`, so every link source (today the register link fields; each new source is a `link_types` row and gets events with no code) and every kind of record whose History reads field changes (register records, tasks, sites, companies, snags, documents, warehouse items). Not applicable: the "who changed it" of the field on the record that holds the link field is still logged by the normal register audit (two lines for that end, one for the field and one for the link; accepted, they say different things).
Privacy: the other end is described by its label only when the writer could read it (`entity_ref` as the caller); otherwise by its kind.
Follow-up named: scoped audit readers (module key and region on the row) see only the full-reader view until the audit row carries the module of the kind; checked against LH-19 bulk link before that is built.
