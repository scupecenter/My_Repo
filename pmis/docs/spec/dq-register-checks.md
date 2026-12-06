# Spec: Data quality checks for register records (CP-01)

Contract 0.15.4127. Migration 4127 (`db/sql/4127_dq_register_checks.sql`, mirror
`apps/api/prisma/migrations/4127_dq_register_checks/migration.sql`). Row CP-01 of the joint review (2026-12-05), with
R-3 folded in per the joint ruling that keeps R-3 closed as a standalone item.

## Setting

`data_quality.report` gains the key `required_register_fields`: a closed list of `register_key.field_code` pairs an
admin designates as expected to be filled. The default carries the nine R-3 completeness fields (see the plan). The
key is optional in the PUT body: a writer that does not send it keeps the stored designations. Validation, audit
(`data_quality_update`), step-up and If-Match are unchanged.

## Checks (each switched on in Settings > Data > Quality; all four off in the default setting)

All four read only the current (`is_current`) version of each record, scoped to the caller's regions by the register
visibility rule (`is_global` OR region visible, plus the optional region filter). A row carries the register key, the
record `entity_id`, the region and the name of what is wrong. No field value is ever returned.

- `register_required_empty` — a required field (`register_fields.required`, active, not derived) or a designated
  expected field is empty (`NULL` or blank). Designated pairs that are not active fields report nothing.
- `register_duplicate_number` — one value of an active text field named `*_no`, `code` or `number` is held by two or
  more current records of the same register. Warn-only (E-09). The row lists the record ids, never the value.
- `register_dates_out_of_order` — for a declared opener/closer date pair with the same stem (see the plan for the
  word lists), the record's earlier date is after its later date. Only whole ISO dates (`YYYY-MM-DD`) compare.
- `register_dangling_links` — a declared link field (`register_links` or `register_table_links`, active) holds a UUID
  that no current record of the target register (or row of the fixed source: cluster, company_contact,
  document_slot) still has.

## Doors

- `data_quality_normalize` (redefined): longer closed check list, the new key, backward compatible.
- `dq_register_link_fields()` (new, read-only, definer-owned): the unioned active link catalogue for the dangling
  check. Granted to `pmis_app`; the catalogues themselves stay definer-only.

No table, column, grant, permission or route change. The report writes nothing.
