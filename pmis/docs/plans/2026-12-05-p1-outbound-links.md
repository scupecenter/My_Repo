# Outbound links (G-B08, G-B22, G-B23, G-B24) — records review 2026-12-05

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

Migration 4146, mirror `db/sql/4146_p1_outbound_links.sql`. Additive: new fields and `register_links` rows with `enforce = false`; the only change to existing rows is the `same_site` fix.

- **G-B22** `permits_hse` gains outbound links: `procurement_record_id` (same-site) and `acquisition_record_id` (same-site).
- **G-B23** `procurement` gains `contractor_record_id` → contractors (record type `company`).
- **G-B24** `contractors` gains `procurement_record_id` → procurement.
- **G-B08** `same_site = true` on the procurement links of `dismantle`, `car_dispatcher`, `the utility register key`, `contract_boq`, `meetings` — the same update 0409 already applied to warehouse/issues/quality/change_control/financial_advances/invoices. `enforce` stays off everywhere (switched on per the orphan-check rule).

## Done (verified 2026-12-09)

- 4146_p1_outbound_links + byte-identical mirror
- the four new link rows (permits_hse pair, procurement to contractors, contractors to procurement) all with enforce=false
- the same_site update for the five registers
