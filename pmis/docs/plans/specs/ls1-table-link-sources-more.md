# Table link sources: tasks and gates (LS-1 items 8, 9)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

Migration 1089 (mirror `db/sql/1089_table_link_sources_more.sql`). Additive: two sources in the table link picker (1088), three `register_table_links` rows and one optional field. No table, no grant to a role, no permission change.

Sources: task_definition (value is the task code) and phase_gate (value is the gate code). Links: deliverables.task_code, deliverables.gate_code, meetings.minutes_doc_id (site document, new optional field).

Item 10 (tools_equipment calibration alert) needs nothing new: next_due_date feeds the expiry radar (0597) and the date_approaching alert rule.

Rollout: applies to deliverables and meetings. Does not apply to deliverables.acceptance_ref (linked in 1087 through acceptance_record_id) or to the old meetings.minutes_ref text field (kept).

## Done (verified 2026-12-09)

- 1089_table_link_sources_more + mirror
- the two new sources (11 identifier hits)
- the three link rows including meetings.minutes_doc_id
