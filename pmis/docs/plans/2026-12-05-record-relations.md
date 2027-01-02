# I-3 stage 1 and 1b: typed record relations (2026-12-05, migrations 4207 and 4208, contract 0.15.4996)

Spec: `docs/specs/i3-typed-relations-dependencies.md` (#3072). Stage 1 and 1b. Stages 2 and 3 follow the spec.

- Table `record_relations` (from and to register and entity). It is a door table: owner pmis_definer, no table right for pmis_app (also revoked in `app_grants.sql`), read and written only by the functions. It is record data in the data reset plan (patched in place: deleted with its from record).
- The relation types are a catalogue, not a CHECK: settings key `registers.relation_types` (version, types with `key`, `label_en`, `label_ar`, `inverse_label_en`, `inverse_label_ar`, `blocking`, `active`), seeded with `blocks` (blocking), `duplicates` and `relates`. `GET /settings/relation-types` (any signed-in user), `PUT` (admin.settings edit, reason, If-Match, audited, `admin_save_relation_types`). The seeded types cannot be removed, `blocks` stays blocking, a type that relations use cannot be removed (switch it off). Settings > Registers > Relation types, EN/AR.
- Functions `record_relations_of`, `record_relation_add` (edit right on the source record, same site, an active type, no loop through blocking types, audited) and `record_relation_remove`. No grant, RLS or role widening.
- API `GET`, `POST`, `DELETE` on `/registers/{register_key}/records/{entity_id}/relations`.
- Web: a "Relations" section in the record drawer (both directions, labels from the catalogue, add and remove for those who can edit). A relation informs only and changes no record.
- 1b (migration 4208): the reviewer warning `blocked_by_open` (never blocking): a record in review or approval gets one warning per blocker (a blocking type) that is still entry, in review or in approval, only for blockers the caller may view. `reg_warnings` is wrapped once (`reg_warnings_pre_4208`).
- Checked locally on PostgreSQL 16 with the whole migration chain replayed: both migrations apply and re-apply, the functions work as an admin (add, both directions, loop, other site, bad type, catalogue save, stale version, the warning).
