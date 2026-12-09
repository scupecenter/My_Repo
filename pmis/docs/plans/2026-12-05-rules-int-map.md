# Map-valued register rules (G-C11) — records review 2026-12-05

Migration 4205, mirror `db/sql/4205_rules_int_map.sql`, contract tag 0.15.4993 (the `version:` line is untouched).

The Register Rules screen (429, 642) offered only boolean and text keys, so the other rules of a register could be changed only by SQL. The first map-valued key is `permits_hse.levels_by_kind`, the approval path per request kind (`access_permit` 2, `assignment_letter` 1, `exploratory_visit` 1), read by `fa_new_draft` (`825:59`).

- **Catalogue:** the type `int_map` (a map of list code to whole number) with the key's `catalogue` (`SiteRequestKind`) and seeded default. The old catalogue function is kept as `register_rule_catalogue_pre_4205()` and the new one appends the entry.
- **Writer:** `admin_register_rules` is patched in place. For an `int_map` value: not empty; every code an active value of the catalogue (`unknown_kind`); every level a whole number from 1 to the register's `approval_levels` (`invalid`). Gate unchanged: System Admin or `fields.edit` delegate, reason, ETag, audit with before and after.
- **Scope:** a change applies to new requests only, because the map is read when a draft is created. In-flight approvals keep their level. No table, permission key, role or grant change.
- **Web:** Settings > Register rules shows one number field per kind with a Save button and the usual reason dialog. The remaining map and list keys (`scope_rows`, `refused_scopes`, field lists) stay read only under "other".
