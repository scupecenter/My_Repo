# I-3 stage 1: typed record relations (2026-12-05, migration 4207, contract 0.15.4996)

Spec: `docs/specs/i3-typed-relations-dependencies.md` (#3072). Stage 1 only.

- Table `record_relations` (from and to register and entity, type `blocks`, `duplicates` or `relates`). The type list is a CHECK in stage 1 (the spec said catalogue; a catalogue is a later stage).
- Functions `record_relations_of`, `record_relation_add` (edit right on the source record, same site, no loop of `blocks`, audited) and `record_relation_remove`. No grant, RLS or role change; the table is reached only by the functions.
- API `GET`, `POST` and `DELETE` on `/registers/{register_key}/{entity_id}/relations`.
- Web: a "Relations" section in the record drawer (both directions, "Blocked by" shown for the target, add and remove for those who can edit). A relation informs only and changes no record.
- Deferred to stage 1b: the `blocked_by_open` warning on completion. Stages 2 and 3 follow the spec.
