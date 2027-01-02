# Table link sources: tasks and gates (LS-1 items 8, 9)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Migration 1089 (mirror `db/sql/1089_table_link_sources_more.sql`). Additive: two sources in the table link picker (1088), three `register_table_links` rows and one optional field. No table, no grant to a role, no permission change.

Sources: task_definition (value is the task code) and phase_gate (value is the gate code). Links: deliverables.task_code, deliverables.gate_code, meetings.minutes_doc_id (site document, new optional field).

Item 10 (tools_equipment calibration alert) needs nothing new: next_due_date feeds the expiry radar (0597) and the date_approaching alert rule.

Rollout: applies to deliverables and meetings. Does not apply to deliverables.acceptance_ref (linked in 1087 through acceptance_record_id) or to the old meetings.minutes_ref text field (kept).
