# Derive rules: lookups from any register + rollups (I-2, G-B18, G-B19) — records review 2026-12-05

Migration 4149, mirror `db/sql/4149_derive_lookup_rollup.sql`. The derive engine (0363) was already generic on `source_register`; the gaps were seeds and the missing aggregate mode.

- **Rollups (I-2)**: a rule with `direction: "reverse"` and `aggregate: count|sum|min|max` aggregates the source-register records that name the target record in a link field **of the source register** (mirror = the existing forward `link_field` lookup). Computed on read, never stored; same narrow disclosure and `derive_disclosed` audit as 0363. Sum/min/max read only numeric-looking values.
- **G-B18**: `dismantle`, `change_control`, `invoices`, `contract_boq`, `meetings` get the contractor / PR lookups the other seven registers had (10 rules, enabled).
- **G-B19**: the first rules whose source is not procurement are now possible and two are seeded as rollups on procurement: `invoice_count` and `invoiced_total` (reverse over `invoices.procurement_record_id`, field `amount`).
- `admin_save_derive_rules` validates the new keys (`direction`, `aggregate`); a reverse rule needs an aggregate and the link field of the source register. Append-only seed: a rule key the owner already edited is not touched.

No table, no permission, role or grant change; the two functions keep their door grants.
