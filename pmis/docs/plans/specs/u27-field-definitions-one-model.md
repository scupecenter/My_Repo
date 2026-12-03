# U-27 One field definition model, first slice (migration 4815)

Today: FieldDefinition + FieldListValue + FieldPermission (site, milestone, gate, task and other entity fields) and RegisterField + ListCatalogue + ListValue (registers).

This slice adds two read models, `field_definitions_all` and `field_lists_all` (security invoker views), that present both stores as one: owner kind (the entity type, or `register`), owner key, code, labels, type, required, section, order, active, list reference. Nothing moves. No write path, no permission key, no role, no change to any field permission (`field_permissions` is not read). A parity test compares view rows to store rows.

What remains (not done here, needs its own review because it moves live data): one write door per owner kind, folding `FieldListValue` into the catalogue store, folding the register field table into the one definition table, re-pointing readers and the custom-fields routes, and the Settings screens. Field permissions are untouched until that step is approved separately.

## Step 2 (migration 4820): one write door
`field_save(owner_kind, id, input, reason, version)` routes an entity owner kind to `admin_save_field`; `list_value_save('catalogue:<code>', id, patch, reason, version)` routes to `admin_save_list_value`. Their own right check, reason, step-up and audit run unchanged inside. The owner kind must be the field's own. Field permission keys in the input are refused at this door (they keep their existing door only). Register owner and `field:` lists have no door here yet. No table, data move, key, role or widening.
Still remaining: a register field write door, folding list values into the catalogue store, folding the register field table, switching readers.

## Step 2 (migration 4825): register field doors
`register_field_save`, `register_field_delete` and `register_fields_order` route to the existing admin_reg_field_* doors (right, reason, version, audit unchanged); field permissions are refused. Correction to step 1: a register field door did exist (admin_reg_field_save), only the one-model door lacked it. Not folded: list values (`field_list_values` into `list_values`) and the register field table into field_definitions; both are data moves with live readers and need the Prisma readers switched, and are left behind the view for a reviewed follow-up. Field permissions stay untouched.

## Step 3 (migration 4828): list value copy
field_lists_copy / field_lists_uncopy / field_lists_parity copy field_list_values into list_catalogues and list_values (catalogue FL plus the field id), idempotent and reversible, not run by the migration. Readers and writers still use field_list_values; they switch only after a parity run is empty. Not folded: the register_fields table into field_definitions (a different column set, 4 readers in the API and the register screens; own change).

## Step 4 (migration 4874): the copy follows saves
`field_list_follow(field id)` keeps the copy catalogue of one field in step with field_list_values after a save; it does nothing until `field_lists_copy` has been run (no catalogue). `admin_save_field` is renamed `admin_save_field_core` and wrapped with the same signature and result; its checks, version and audit run unchanged inside. Readers still read field_list_values, so what a reader sees does not change, and parity stays empty. The reader switch itself is a later reviewed change. The Settings screens and the register_fields fold are a separate branch.
