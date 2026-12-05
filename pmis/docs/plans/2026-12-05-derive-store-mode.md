# G11: derived values stored (migration 4217)

derive.rules (0363) showed a value on read and never stored it. A rule now has `mode` (`show` default, `store`) and `target_field`.

- `admin_save_derive_rules` is patched in place: known keys, `mode` in (show, store), a store rule needs an active, typed-in (not derived, not auto-numbered) target field of the right type (text for a company value, else the type of the source field).
- `derive_values()` skips store rules, so a stored field stops showing as derived.
- Store at source approval: the existing link-fill path `reg_link_fills_apply` (trigger zz_reg_link_fills, same event) calls `derive_store_on_approved()`; targets still in entry with the field empty are filled, audited `derive_stored`.
- Store at target save: `reg_computed_apply` calls `derive_store_apply_row()` for a record in entry; an empty field is filled once.
- Never: overwrite a typed value, touch an approved target. No trigger, table, grant or permission; no store rule seeded. Proposals for the show rules are left to Ahmed per rule.

Tests: static shape test; SQL on PG16 (validation of a bad target field, disabled rule changes nothing, enabled rule fills entry target at approval, typed kept, approved target untouched, target save fills once, show mode skips the stored rule); web screen test.
