# Optional Project Board (migration 99950)

A Project Board is not a new module, table or route. It is a row of the one
`steering_committees` table with `scope_kind='project'`, a `project_id` and a
`parent_committee_id` pointing at its steering committee. `scope_kind`
carries `global`, `portfolio`, `project` and `party`; scope consistency and
parent-cycle prevention are enforced by the 99950 guard trigger, with indexes
on `project_id`, `parent_committee_id` and `(scope_kind, enabled)`. RLS stays
forced with the existing steering policies; the SQL doors remain the only way
in.

## Seats

`steering_committee_members.role` keeps the seven original roles and gains
the three standard project-board seats: `executive`, `senior_user`,
`senior_supplier`. Members are registered users chosen by `user_id` only;
suggestion/filtering by project role is presentation only. The board surface
shows the three standard seats plus the optional `pmo_secretary`. An enabled
project board requires at least one active `executive`, enforced in the API
pre-check and in `steering_project_board_link`.

## Settings

Three settings-engine keys, off by default, written only through
`admin_save_setting` with reason, audit and step-up declared in the registry
(where-used consumers declared; rollback is delete back to the declared
default):

- `governance.project_board_enabled=false`
- `governance.project_board_default_escalation_policy=parent_steering`
  (`parent_steering` | `pmo_then_parent` | `manual`)
- `governance.project_board_required_for_high_value=false`

Escalation reads the `governance.authority_matrix` tolerance: over tolerance,
high-value board required, acknowledgement overdue, and undecided/quorum
failed are the four escalation rules. While disabled, the board section,
badge and escalation are hidden and nothing changes.

## Relations, events, templates

The board joins the one relations registry (`entity_kinds`
`steering_committee`, link types `project_board_project` and
`project_board_parent`, `record_links` mirrored from the FK columns), so
EntityRelatedService and Impact read it without a second store. Six events
(`project_board_created`, `project_board_updated`,
`project_board_member_changed`, `project_board_submission_escalated`,
`project_board_decision_referred`, `project_board_disabled`) emit through the
one `automation_emit_event` Outbox intake with dedupe keys and an echo guard.
An optional Zero-Code starter (`project-board-optional`) and a proposal-only
PMO Assistant template (`project_board_brief`, read/prepare) ship with it; the
PMO Command Center badge counts pending board submissions and is 0 while off.
