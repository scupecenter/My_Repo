# Optional Project Board (99950)

- Project Board over the one `steering_committees` table: `scope_kind`
  global/portfolio/project/party, `project_id` + `parent_committee_id`,
  indexes, scope consistency, cycle prevention, existing forced RLS.
- Member roles widened with `executive`, `senior_user`, `senior_supplier`
  beside the seven original roles; members by `user_id` only, at least one
  active executive before a board is enabled.
- Settings `governance.project_board_enabled=false`,
  `governance.project_board_default_escalation_policy`,
  `governance.project_board_required_for_high_value=false` through the one
  settings engine with where-used, audit, step-up and rollback to default.
- Relations registry links, six Outbox events with echo guard, four
  escalation rules linked to the authority matrix, optional Zero-Code
  template, Command Center badge and proposal-only Assistant template.
  Board hidden while off.
