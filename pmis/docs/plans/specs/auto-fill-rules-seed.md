# Auto-fill rules: the rest of the default set (FINAL-S2, migration 8022)

The auto-fill engine (8020, L1: guarded setting `registers.link_derive`, the door `admin_save_link_derive`, the Settings screen) got its
first default set in 8021 (FINAL-R2). This migration loads the rest of the agreed default set, ON (`enabled`), editable afterwards in
Settings with a reason and audit, same as the first set.

- An extension booking starts with the engineer, the driver and the guard of the booking it continues
  (`car_dispatcher.parent_booking_id` -> `engineer_user_id`, `driver_user_id`, `guard_user_id`; the guard field is added here).
- A top-up advance starts with the custodian and the engineer of the advance it continues
  (`financial_advances.parent_advance_id` -> `custodian_user_id`, `engineer_user_id`; the engineer field is added here).
- An Optical fiber record starts with the team of its order (`optical_fiber.procurement_record_id` -> procurement `team_id` -> `team_id`; the Optical fiber team
  field is added here, an `external_team` picker beside the existing free-text `internal_fiber_team`).
- As with the first set: the form fills only still-empty fields, and the person can change a filled value (a copy, never a read-only
  derive).

Already ON, not seeded here on purpose:

- contractor and PR/PO into grid_power, optical_fiber, car_dispatcher, financial_advances, warehouse, quality and issues: the SHOW derive rules of
  0363 (grid_power extended by 1090), read from the order, never stored or typed;
- team into quality, PR/PO into invoices and warehouse, the RN number into dismantle: the first set (8021).

Not covered: approval fills (0772, automation 9) stay seeded empty - none of the agreed themes has a target field on the pointed
record.

Idempotent: a rule is appended only when the same (register_key, field, to_field) is absent, so rules a site wrote or edited in
Settings are kept untouched. Additive: no table, no route, no grant, role or permission change.
