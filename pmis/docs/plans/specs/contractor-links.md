# Links for deliverables, tools and equipment, daily plan and risks (LS-1 item 1)

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

Migration 1082 (mirror `db/sql/1082_contractor_links.sql`). Additive: optional fields and `register_links` rows only. No table, no grant, no permission change.

Links: deliverables.contractor_id -> contractors (company); tools_equipment.contractor_id -> contractors (company); tools_equipment.warehouse_record_id -> warehouse; daily_plan.contractor_id -> contractors (company); risks.contractor_id -> contractors (company); risks.meeting_id -> meetings.

Reuses `register_links` (0409). Enforce stays off until the orphan report is clean. Fields go to the last section of each register.

Rollout: applies to deliverables, tools_equipment, daily_plan, risks. Not here: task, gate and user pickers (other mechanisms, queued).
