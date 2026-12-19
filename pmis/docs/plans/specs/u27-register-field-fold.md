# U-27 step 4: the register field store folded into the one table, behind a switch (migration 4833)

U-27 so far: one read model over the two field stores (4815), one write door per owner kind (4820, 4825), the field list values copied into the one list store (4828). This slice folds the register field store itself into `field_definitions`, behind the setting `fields.register_fold`, off by default.

What changes:
- `field_definitions` gains the owner `register` (entity_type) with its owner key in `register_key`, and the register-only attributes: `is_actual`, `derived`, `options`, `in_list`, `list_catalogue`. The data type enum gains the register column types. A register row is exactly a row with entity_type `register` and register_key set; `(register_key, code)` is unique there, as in `register_fields`.
- `register_fields_fold()` copies every register_fields row into the one table (ON CONFLICT DO UPDATE only where a value differs: idempotent). `register_fields_unfold()` removes exactly the folded rows. `register_fields_fold_parity()` lists rows missing, extra, or different. None of them is run by the migration.
- The switch `fields.register_fold` (`{"enabled": false}`, a guarded settings key) is read by `register_fold_state()` and written only by `admin_set_register_fold(enabled, reason, version)`: the `fields` admin right, a reason, a version check, an audit row `register_fold_update` with before and after. Turning it ON runs the fold and refuses while a parity run is not empty. Turning it OFF only flips the switch; the folded rows stay for the next ON.
- New routes: `GET`/`PUT /settings/register-fold` (contract 0.15.4833). The Settings screen is the next slice (step 5, own branch).

What does not change:
- `register_fields` is never moved or dropped here. Readers and writers keep using it until the readers slice (Data entry) switches them, gated on this setting; the table is dropped only in a later reviewed change.
- Field permissions are not part of register fields and are untouched. No new permission key, no role, no access widening: the fold runs as a `fields` admin, the doors keep the existing right check.

Rollback: switch the setting OFF (one door call), then `register_fields_unfold()`. The migration's columns, enum values and functions are additive and stay harmlessly; `register_fields` was never touched.

## Step 5 (this change's sibling slice): the Settings screen
Settings, Registers, Field fold (`/admin/settings/registers/fold`): the switch state, the register store and one-table row counts, the open parity rows, the last change (time and person), and the on/off action behind a reason dialog. It reads and writes only through the step-4 doors (`GET`/`PUT /settings/register-fold`); the mock mirrors the contract and a screen test covers off-by-default, the on-save with a reason and the off-save.
