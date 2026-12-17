# CP-01: register records join the Data quality report

Date: 2026-12-05. Owner: Registers agent. Status: ready PR; auditor verifies.

## Why

Joint review row CP-01 (deep-review-61): the Data quality engine (`data-quality.service.ts`, migration 0476) checked
sites, tasks and document slots, but never `register_records` — the largest entry surface. Duplicate numbers were
warn-only (E-09), required empties, out-of-order dates and dangling link ids were unchecked. The joint ruling of
2026-12-05 keeps R-3 closed as a standalone item and folds its completeness fields into this row.

## What

- New migration `4127_dq_register_checks` (byte-identical mirror `db/sql/4127_dq_register_checks.sql`):
  - `data_quality_normalize` redefined: the closed check list gains `register_required_empty`,
    `register_duplicate_number`, `register_dates_out_of_order`, `register_dangling_links`; a new closed-list key
    `required_register_fields` (max 40) whose default carries the nine R-3 completeness fields
    (`procurement.supplier_party_id`, `warehouse.invoice_record_id`, `contractors.insurance_expiry`,
    `incidents.contractor_record_id`, `incidents.authority_notified_date`, `change_control.cost_impact`,
    `change_control.time_impact_days`, `gecol.billing_account_no`, `invoices.gecol_record_id`). A writer from before
    4127 that omits the key keeps the stored designations instead of failing the save.
  - New read door `dq_register_link_fields()` (definer-owned catalogues `register_links` + `register_table_links`,
    unioned) so the API can test declared links without table rights.
  - Owner and grants re-asserted (0155 convention); one audit row `data_quality_applied`.
- `data-quality.service.ts`: the four checks run in the report query, as the existing five:
  - `register_required_empty`: current records missing a required field (active, not derived) or a designated
    expected field. A designated pair that is not (yet) an active register field reports nothing, so the check stays
    silent until the R-3 carrier migrations land.
  - `register_duplicate_number`: one number value on two or more current records of a register (active text fields
    named `*_no`, `code` or `number`). Warn-only; the shared value is never returned, only the record ids.
  - `register_dates_out_of_order`: pairs derived from the field codes — an opener (start, from, request, raised,
    submitted, received, applied, issued, disbursed, invoice, incident) against a closer (end, to, approval,
    resolution, closed, due, paid, accepted, completion, finish) with the same remaining stem; the earlier date after
    the later one flags the record.
  - `register_dangling_links`: a declared link field holding an id that no current record of the target register
    (or row of the fixed source: cluster, company_contact, document_slot) still has.
  - Register rows are read with the caller's regions by the register visibility rule (`is_global` OR region
    visible); only the current (`is_current`) version is checked; rows name the register, the record id, the region
    and what is wrong — never a field value.
- Web: the four checks and the new designations list render on the existing page (Settings > Data > Quality) with
  the same chips; EN/AR labels under `dq.check_register_*` and `dq.rfield_*`. No new route or screen.
- Contract 0.15.4127 in `contracts/openapi.yaml` (the `version:` line is untouched); `schema.d.ts` regenerated.
- Tests: `apps/api/test/data-quality-register-checks.test.ts` covers the door (defaults carry R-3 fields with the new
  checks off, save + closed-list validation, duplicate designation refused, old-writer save keeps designations,
  `dq_register_link_fields()` unions both catalogues).

## Gates

Every new check is OFF by default (the closed list grows; the default setting switches none of them on). Additive
only: no table, column, grant, permission or reader change; the report still writes nothing. No new API route, so the
REAL_API route lists are untouched.
