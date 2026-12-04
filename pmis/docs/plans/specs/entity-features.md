# Entity features (FR-5, F5)

Problem: comments, follows (watches) and personal labels each work for more than one kind of record, but each keeps its own hard-coded list of kinds (comments by task_id or entity_type, watches CHECK, user_label_links CHECK). No screen can ask which features a kind of record has.

Design (additive, no permission change):
- `entity_features` (migration 0924): code, kind (in `entity_kinds`), feature (comments, follows, labels), names EN/AR, storage table, permission module, active flag, order, version. Seeded with the six combinations that exist today. Edited in Settings > Registers > Entity features (names, active, order; reason, If-Match, audited as `entity_feature_update`). Hidden, never deleted.
- `GET /entity-features?kind` lists the rows (names only, no records). A new kind that gets a feature is one row.
- No comment, watch or label row moves; no policy or grant changes.
- Reset: the catalogue KEEPs.

Not in this change: locks (separate sign-off, FR-6), activity feed, one comments or follows table, readers switching to the catalogue.

Registers adjusted: none. Reuses: entity_kinds (FR-1), the settings write pattern (FR-2, FR-4), the data reset plan.

## Addendum (migration 4002, FR-6)
`feature` may also be `locks` (five catalogue rows, display only; enforcement stays with `locks.records`). The follow function reads its kinds from the active `follows` rows. See `entity-catalogue-locks-follows.md`.
