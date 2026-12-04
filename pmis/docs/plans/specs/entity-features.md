# Entity features (FR-5, F5)

Problem: comments, follows (watches) and personal labels each work for more than one kind of record, but each keeps its own hard-coded list of kinds (comments by task_id or entity_type, watches CHECK, user_label_links CHECK). No screen can ask which features a kind of record has.

Design (additive, no permission change):
- `entity_features` (migration 0924): code, kind (in `entity_kinds`), feature (comments, follows, labels), names EN/AR, storage table, permission module, active flag, order, version. Seeded with the six combinations that exist today. Edited in Settings > Registers > Entity features (names, active, order; reason, If-Match, audited as `entity_feature_update`). Hidden, never deleted.
- `GET /entity-features?kind` lists the rows (names only, no records). A new kind that gets a feature is one row.
- No comment, watch or label row moves; no policy or grant changes.
- Reset: the catalogue KEEPs.

Not in this change: locks (separate sign-off, FR-6), activity feed, one comments or follows table, readers switching to the catalogue.

Registers adjusted: none. Reuses: entity_kinds (FR-1), the settings write pattern (FR-2, FR-4), the data reset plan.

## Row-level security (migration 5102, owner decision #52, 2026-12-04)
The owner accepted the `entity_features` table on condition that row-level security is added. 5102 enables and forces RLS with a read policy for everyone who can already read it and a policy for `pmis_definer`, the owner of the one writing door `admin_save_entity_feature`. Same pattern as 5101 (`entity_kinds`). No grant, role, permission key or door changes. Other tables of the stack without RLS (`file_sources`, `link_types`, `record_locks`, `record_column_locks`) are not part of this decision.
