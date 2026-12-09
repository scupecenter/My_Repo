# R7 add-on: outbound kinds for safety certificates, alert rules, issues (draft)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Spec note for PR #1649, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R7 add-on: outbound kinds for safety certificates, alert rules, issues (draft)
- Base branch: `main`
- Size: 14 files changed, 275 insertions(+), 1 deletion(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1575_outbound_more_kinds.sql, 1601_outbound_more_kinds_2.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (18): event_sla_not_started, event_sla_missing_attachment, event_sla_escalation, event_sla_near_max, event_sla_exceeded, event_sla_record_breach, event_sla_record_warning, event_sla_record_overdue, event_sla_task_warning, event_sla_task_overdue, event_due_date, event_expiry_radar, event_team_safety_cert, event_alert_rule, event_snag_raised, event_snag_closed, event_risk_raised, event_risk_changed
- ar (18): event_sla_not_started, event_sla_missing_attachment, event_sla_escalation, event_sla_near_max, event_sla_exceeded, event_sla_record_breach, event_sla_record_warning, event_sla_record_overdue, event_sla_task_warning, event_sla_task_overdue, event_due_date, event_expiry_radar, event_team_safety_cert, event_alert_rule, event_snag_raised, event_snag_closed, event_risk_raised, event_risk_changed

## Tests added
- outbound more kinds 2 (contract 0.15.1601) (`apps/api/test/outbound-more-kinds-2.test.ts`)
- the database list holds the new kinds and keeps the older ones (`apps/api/test/outbound-more-kinds-2.test.ts`)
- a destination may list the new kinds (`apps/api/test/outbound-more-kinds-2.test.ts`)
- the register_records trigger function writes the risk kinds (`apps/api/test/outbound-more-kinds-2.test.ts`)
- outbound more kinds (contract 0.15.1575) (`apps/api/test/outbound-more-kinds.test.ts`)
- the database list holds the new kinds and keeps the old ones (`apps/api/test/outbound-more-kinds.test.ts`)
- a destination may list the new kinds; an unknown kind is refused (`apps/api/test/outbound-more-kinds.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1575_outbound_more_kinds/migration.sql`
- `apps/api/prisma/migrations/1601_outbound_more_kinds_2/migration.sql`
- `apps/api/src/integrations/outbound.schema.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `contracts/openapi.yaml`
- `db/sql/1575_outbound_more_kinds.sql`
- `db/sql/1601_outbound_more_kinds_2.sql`
Tests:
- `apps/api/test/outbound-more-kinds-2.test.ts`
- `apps/api/test/outbound-more-kinds.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-outbound-more-kinds-2.md`
- `docs/changelog-fragments/2026-12-01-outbound-more-kinds.md`

## Done (verified 2026-12-09)

#1649 merged; both mirrors and both test files on main
