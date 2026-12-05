# Dismantle, incidents and lessons learned P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3). Migration 4143, mirror `db/sql/4143_dismantle_incidents_lessons_p1.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Dismantle**: `rfd_file` (file), `recovered_materials`, `disposal_method` (list: Scrap, Sale, Return to warehouse, Other), `dismantle_cost`, `restoration_verified` (yes_no). A warehouse link for recovered items stays out (the movement belongs in `wh_movements`).
- **Incidents**: `reporter` (user), `location_detail`, `authority_ref`, `evidence_file` (file), `injured_names`, `witness`, `action_owner` (user), `action_due_date`.
- **Lessons learned**: `lesson_owner` (user), `action_due_date`, `applied_to_sites` (multi_site), `effectiveness_checked` (yes_no), `evidence_file` (file). `applied_to` is already the Settings list LessonAppliedTo (1503); the incident/issue links exist — the review's notes predate them.
