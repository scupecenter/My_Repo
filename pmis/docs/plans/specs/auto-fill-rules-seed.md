# Auto-fill rules: the rest of the default set (FINAL-S2, migration 1111)

The auto-fill engine (0857, L1: guarded setting `registers.link_derive`, the door `admin_save_link_derive`, the Settings screen) got its
first default set in 1094 (FINAL-R2). This migration loads the rest of the agreed default set, ON (`enabled`), editable afterwards in
Settings with a reason and audit, same as the first set.

- An extension booking starts with the engineer and the driver of the booking it continues
  (`car_dispatcher.parent_booking_id` -> `engineer_user_id`, `driver_user_id`).
- A top-up advance starts with the custodian of the advance it continues
  (`financial_advances.parent_advance_id` -> `custodian_user_id`).
- As with the first set: the form fills only still-empty fields, and the person can change a filled value (a copy, never a read-only
  derive).

Already ON, not seeded here on purpose:

- contractor and PR/PO into gecol, hlc, car_dispatcher, financial_advances, warehouse, quality and issues: the SHOW derive rules of
  0363 (gecol extended by 1090), read from the order, never stored or typed;
- team into quality, PR/PO into invoices and warehouse, the RN number into dismantle: the first set (1094).

Not covered: team into hlc (`procurement.team_id` is an external_team id, `internal_fiber_team` is a text/list field; the engine copies
same-typed fields only); approval fills (0772, automation 9) stay seeded empty - none of the agreed themes has a target field on the
pointed record.

Idempotent: a rule is appended only when the same (register_key, field, to_field) is absent, so rules a site wrote or edited in
Settings are kept untouched. Additive: no table, no route, no grant, role or permission change.
