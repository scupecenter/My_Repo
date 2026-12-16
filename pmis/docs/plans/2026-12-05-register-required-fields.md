# Register required fields (migration 4221)

## Context

The registers best-practice review (§1.4 A-all-1(2)) found that 49 of 456
field rows are `required=true`, and whole registers have none
(`rf_design` 0/44, `as_built` 0/32, `readiness_handover` 0/13,
`car_dispatcher` 0/26, `financial_advances` 0/29, `contractors` 0/16).

## Decision rule

A `required` flag is enforced by `reg_clean_data` on **every save in entry**,
so a field may only be flagged when two conditions hold:

1. it must never be empty in a finished record, **and**
2. it is known — or defaulted — at record creation, so the flag cannot block a
   legitimate early save.

That is the existing pattern: identity + key date + status
(`procurement.scope` + `order_status`, `issues.pending_issue` +
`raised_date` + `issue_status`, `invoices.invoice_date` ...).

## Flagged here (5 fields)

| Register | Field | Why it passes the rule |
|---|---|---|
| rf_design | site_type | a design is always for a site of a known type |
| rf_design | tssr_status | always has a status; defaulted to Pending by 4220 |
| optical_fiber | fiber_status | always has a status; defaulted to Requested by 4220 |
| quality | result | always has a result; defaulted to Pending by 4220 |
| risks | status | always has a status; defaulted to Open by 4220 |

Four of the five pair with a default from 4220; if 4221 lands first there is
no breakage, only manual picking until 4220 lands.

## Deliberately NOT flagged

- **Mixed-kind registers stay in validation code, not flags.** The `required`
  flag has no `record_type` awareness, so it cannot express "required for a
  contract row but not for a company row". The kind-conditional rules already
  exist and are kept:
  - `contractors`: `reg_validate_catalog` / `reg_validate_contractors_p4b`
    (contract rows: `contract_ref`, `contract_start`, `contract_scopes`;
    team rows: `specialization` when active).
  - `car_dispatcher` + `financial_advances`: the `b_fa_rules` entry trigger
    (vehicle: `plate_no`, `vehicle_status`, `permit_expiry`,
    `insurance_expiry`; booking: `procurement_record_id`, `from_date`,
    `to_date`, vehicle or waiting reason; advance: `procurement_record_id`,
    `advance_scope`, `custodian_user_id`, `advance_kind`,
    `requested_amount > 0`, disbursed fields when disbursed).
- **`as_built.as_built_date`**: the register covers a CW part and a TE part,
  and the date sits in the TE submission section; a CW-only record (TE
  `part_not_applicable`) legitimately has no TE submission date. The
  mandatory content of an as-built record is the per-item quantities, which
  cannot be expressed as a required flag.
- **`readiness_handover.om_acceptance_date`**: the record is created at
  commissioning, before O&M acceptance, and legacy handovers have no O&M
  acceptance at all. Requiring the date at entry would block both.
- **`quality.severity`**: a passed inspection has no severity (Severity is
  Critical / Major / Minor, no N/A). Only `result` is mandatory.
- **`rf_design.tower_type` / `tower_owner`**: decided during design, possibly
  after the record is created (nominal stage). Facts, not creation-time data.
- Everything else already required, or optional by nature (notes, references,
  follow-up dates).

## Follow-up (not this PR)

The as-built and readiness cases above are part-conditional, like the
mixed-kind registers: they need a kind/part-aware validation rule in their
validators, not a flag flip. That is a separate build.

## Verification

- `pmis/apps/api/test/register-required-fields.test.ts`: asserts the five
  fields are required, and that `reg_validate_catalog`,
  `reg_validate_contractors_p4b` and the `b_fa_rules` trigger still exist.
- Manual: save a new rf_design / optical_fiber / quality / risks record without the
  flagged field; the save is refused with the required-field error.
