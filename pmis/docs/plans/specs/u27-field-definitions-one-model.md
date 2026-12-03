# U-27 One field definition model, first slice (migration 4815)

Today: FieldDefinition + FieldListValue + FieldPermission (site, milestone, gate, task and other entity fields) and RegisterField + ListCatalogue + ListValue (registers).

This slice adds two read models, `field_definitions_all` and `field_lists_all` (security invoker views), that present both stores as one: owner kind (the entity type, or `register`), owner key, code, labels, type, required, section, order, active, list reference. Nothing moves. No write path, no permission key, no role, no change to any field permission (`field_permissions` is not read). A parity test compares view rows to store rows.

What remains (not done here, needs its own review because it moves live data): one write door per owner kind, folding `FieldListValue` into the catalogue store, folding the register field table into the one definition table, re-pointing readers and the custom-fields routes, and the Settings screens. Field permissions are untouched until that step is approved separately.

## Step 2 (migration 4820): one write door
`field_save(owner_kind, id, input, reason, version)` routes an entity owner kind to `admin_save_field`; `list_value_save('catalogue:<code>', id, patch, reason, version)` routes to `admin_save_list_value`. Their own right check, reason, step-up and audit run unchanged inside. The owner kind must be the field's own. Field permission keys in the input are refused at this door (they keep their existing door only). Register owner and `field:` lists have no door here yet. No table, data move, key, role or widening.
Still remaining: a register field write door, folding list values into the catalogue store, folding the register field table, switching readers.
