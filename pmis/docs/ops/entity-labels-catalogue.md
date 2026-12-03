# Labels read their kinds from the catalogue (FR-6 step 1, migration 1112, contract 0.15.1112)

Personal labels no longer keep their own list of kinds. `label_assign()` and `label_links()` read the catalogue (`entity_kinds`, `entity_features`).

- **Adding a kind.** A kind that gets a `labels` row in `entity_features` (and exists in `entity_kinds`) gets labels with no code change: the route `/labels/{id}/assign`, `/labels/links` and `/entities/{kind}/{id}/labels` accept it.
- **Hiding.** Hiding the `labels` row of a kind in Settings > Registers > Entity features stops new labels on that kind. A person can still read and remove their own labels on it.
- **Unchanged.** Labels stay personal. Same two kinds today (site, register record), same context rule, same messages. No rule about who may read a record changes.
- **Follows.** The kind check for follows moved to the catalogue in migration 4002 (see `entity-catalogue-locks-follows.md`). The read rule for following is not part of the catalogue.
