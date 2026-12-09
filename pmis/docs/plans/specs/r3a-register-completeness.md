# R-3 group A: register completeness (migration 3670, contract 0.15.3670)

Source: the all-registers review R-3 (findings 1a, 3a, 8a, 14a, 14b, 21a), built in full by the owner's instruction of 2026-12-02 18:16.

## What changes
| Register | Field | Type | Notes |
| --- | --- | --- | --- |
| procurement | `supplier_party_id` | company id | Picker over the active companies of the Contractors list (`GET /registers/procurement/supplier-options`, Procurement view). Errors `invalid`, `unknown_company`, `supplier_required`. |
| gecol | `account_no` | text | GECOL billing account. |
| contractors | `insurance_expiry` | date | Entry added to the expiry radar setting, `enabled: false`. |
| incidents | `contractor_record_id` | declared link | `register_links` row to contractors (company), `enforce = false` until the orphan check passes. |
| incidents | `reportable`, `authority_notified_date` | yes/no, date | A date needs `reportable = yes` (`not_reportable`) and cannot precede `incident_date` (`before_incident`). |
| change_control | `cost_impact`, `time_impact_days` | number | Days are whole (`whole_days`). |

An invoice that names its order and no supplier reads `supplier_party_id` from the order (and fills `supplier` when empty). A typed supplier always wins. An inactive company is not copied.

## Settings (Settings > Register rules, all default off)
`procurement.supplier_required`, `incidents.reportable_required`, `change_control.impact_required`. Nothing changes on deploy.

## Design
- Reuse only: the 0407 supplier picker and options function, the `register_links` mechanism, the 0430 rules screen, the 1450 radar entry shape. One trigger `r3a_register_rules()` checks the three registers in entry state and never while seeding.
- No new table, no grant to a new role, no permission key, no RLS change, no widening of access. The new route needs the Procurement view, like the other option lists.
- Out of scope here (other R-3 groups): warehouse invoice link (needs #1952), contract_boq item link (#1951/#1969), contact and lease links.

## Tests
`apps/api/test/r3a-register-completeness.test.ts` (own database `TEST_DATABASE_URL_R3A`, CI only). Web: route lists in `localSignIn.test.tsx`.
