# SLA re-point (door-wiring audit, contract 0.15.2793)

The audit of admin doors found one live door with no route and no screen: `admin_repoint_sla` (migration 0005). A task keeps the SLA rule
it opened with; the door is the only way to move the open tasks of one rule to another version of the same task definition (after a rule
set is published with `apply_to_open_tasks` false, or to undo such a choice). The door already carries the whole policy: `sla_rules` edit,
a ceiling on the delegated regions of every affected task, a mandatory reason, an audit row `sla_repoint`, and it never touches an
approved task. This change wires it; the policy is unchanged.

- `POST /settings/sla-rules/repoint` with `{from_rule_id, to_rule_id, reason}` (closed body). 403 without `sla_rules` edit for every
  region an affected task lies in (the door decides), 422 `validation_failed` when the rules do not exist, are the same, or belong to
  different task definitions. Answers `{moved}`.
- Settings > SLA rules, the admin table: one Re-point button per rule with open tasks; a dialog asks for the target rule (only rules of
  the same task are listed) and the reason, then shows how many tasks moved.
- No migration (the door and its grants exist since 0005), no new permission key (the existing `sla_rules` edit governs), no step-up
  (moving open tasks between two versions of the same definition is a normal SLA-admin action, like publishing a rule set without
  applying it, which also needs none).

Other doors checked in the same sweep and left alone: `admin_create_workflow_draft`, `admin_workflow_migration_plan` and
`admin_migrate_sites_to_workflow` are wrapped by the workflow editor doors of 0089 (wired); the auth/session/TOTP intervals, the log
retention floors, the mail caps and the 7-day document export lifetime are security-classified or owner-fixed constants, listed in
`docs/spec/settings-editable-values-audit.md`.
