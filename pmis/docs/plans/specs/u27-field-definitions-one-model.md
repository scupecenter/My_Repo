# U-27 One field definition model, first slice (migration 4815)

Today: FieldDefinition + FieldListValue + FieldPermission (site, milestone, gate, task and other entity fields) and RegisterField + ListCatalogue + ListValue (registers).

This slice adds two read models, `field_definitions_all` and `field_lists_all` (security invoker views), that present both stores as one: owner kind (the entity type, or `register`), owner key, code, labels, type, required, section, order, active, list reference. Nothing moves. No write path, no permission key, no role, no change to any field permission (`field_permissions` is not read). A parity test compares view rows to store rows.

What remains (not done here, needs its own review because it moves live data): one write door per owner kind, folding `FieldListValue` into the catalogue store, folding the register field table into the one definition table, re-pointing readers and the custom-fields routes, and the Settings screens. Field permissions are untouched until that step is approved separately.
