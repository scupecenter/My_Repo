# "Linked" / "not linked" in the filter (LH-15, R3-30)

Problem: a list could not be narrowed to the records that have a link to another record, or to those that have none.

Design (no migration, no change to the saved filter JSON shape):
- Two operators, `linked` and `not_linked`, take no value, on a new field type `link`. The server offers the type to the builder with exactly these operators.
- Every register list gets one field, `has_links` ("Linked records"). Its SQL is an EXISTS / NOT EXISTS over `record_links` for the row's entity id, in either direction.
- Same compiler, same tree limits, same hidden-field and region rules as every other condition. `record_links` has row security: only links whose two ends the caller can read count, so the filter never reveals a link to a record the caller cannot see.
- Saved views store the tree as before; an old view is unaffected.

Rollout: applies to the filter of every register list (and any saved view on it). Not applicable yet: lists of other kinds (sites, tasks, snags, documents, warehouse), which get the same field from their own catalogue as soon as their entity id expression is added there, the operator and the type are generic. Follow-up named: the same field on those lists.
