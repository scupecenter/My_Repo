# Triage assignee (automation item m165, option a)

Scope given by Main on 2026-11-28 (option a): run the assignment rules at triage as a notification only, with no automatic accept or reject.

## Spec
- When a record of a triage-enabled register enters `pending`, call `assign_rule_pick_record(id, 'approve')` (0622) and store the person in `register_records.triage_assignee` (nullable, additive) with the time.
- Notify the person with the existing `task_assigned` kind.
- API: `RegisterRecord.triage.assignee`; list filter `triage_assignee=me`.
- Web: "Assigned to me" filter and an "Offered to" line in the drawer, EN and AR.
- Settings: none new. The rules stay in Settings > Alerts > Automation.

## Reuse
`assignment_rules`, `assign_rule_pick_record`, `reg_notify`, the triage trigger and `reg_triage_act` are unchanged. No table, no grant widened, no role change. Existing records stay untouched (NULL).

## Build
Migration 0824 (mirror `db/sql/823`), `registers.service.ts`, web filter and drawer line, i18n, mock, schema types, openapi enum and history line, API test, web test, Playwright EN/AR spec.
