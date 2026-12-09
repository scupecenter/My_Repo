# Power-utility procurement link (LS-1 item 1, step 1)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Migration 1080 (mirror `db/sql/1080_utility_procurement_link.sql`). Additive: one optional field and one `register_links` row. No table, no grant, no permission change.

- Field `utility.procurement_record_id`, optional, section Request.
- Link to `procurement`, labels `po_wo_no` and `pr_no`, enforce off until the orphan report is clean.
- Reuses `register_links` (0409): picker, Related records panel, orphan report, filters. No new code path.
- `pr_no` and `contractor` stay typed. Reading them from the order is a link fill rule (Settings > Links, #654, #778), not part of this PR.

Rollout: applies to the power-utility register, the one register of this step. Not in this PR, queued with done/remaining counts: acquisition, rf_design, readiness_handover, deliverables, tools_equipment, daily_plan, training_records, risks (need a target register per link, listed in the report).

## Done (verified 2026-12-09)

- migration 1080_utility_procurement_link
- procurement-record field seeded
