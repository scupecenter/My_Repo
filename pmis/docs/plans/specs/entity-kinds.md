# F1 entity registry (FR-1, contract 0.15.4097)
Additive. One new table `entity_kind_catalog`, RLS (seeding writes only), owner pmis_definer, KEEP in `data_reset_plan()`. No role, policy or permission key. Nothing changes for users: the API constant `ENTITY_KINDS` stays the source of the related-records endpoint until a later PR moves it.

## What
- `entity_kind_catalog`: the six non-register kinds (site, company, task, snag, document, warehouse_item) with their table. Registers are not copied: every `register_definitions` row is a kind (source `register`).
- `entity_ref_valid(kind, id)`: a check that the kind is active and the row exists. It is not a table: a reference stays where the link lives (`register_links`, `record_links`), so there is no second link store. EXECUTE for the definer only.
- `entity_kind_catalog_json()`: the catalogue (admin.settings, read only), EN and AR names.

## Rollout (decRC-1)
Every place that holds a list of kinds: the related-records rules constant (moves in a follow-up, listed in `fr-rollout-scan.md`), the Related button hosts and the link catalogue pickers. A new kind is one row; registers need nothing.

## Rollback
Drop the table and the two functions; nothing reads them yet.
