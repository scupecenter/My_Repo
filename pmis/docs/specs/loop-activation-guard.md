# Loop activation guard (migration 99984, contract 0.15.99994)

The four fail-closed scheduler loops — `sales_readiness` (9968),
`ext_sync`, `jira_sync`, `approval_escalation` (9920) — stay seeded OFF
and `jobEnabled` fails closed for them. Migration 99984 removes the
blind toggle and gives each loop a safe activation path from
Settings > Logs > Job runs. No loop is switched by the migration.

## Screen and doors

- `GET /settings/loop-activation` — every signed-in user reads each loop
  with `is_active`, prerequisite `checks` (key, ok), `missing` keys,
  `last_test` and `can_activate`. No secret value is ever returned.
- `POST /settings/loop-activation/{code}/tests` — System Admin (or an
  all-regions `admin.settings` delegate) with a reason: computes the
  prerequisites live, records the result in `loop_activation_tests`,
  audits `loop_activation_test`, switches nothing.
- `PUT /settings/loop-activation/{code}` — activation requires every
  prerequisite holding at that moment, the latest test passing within
  24 hours, a reason, the registry version (If-Match) and a fresh
  step-up; audited `loop_activation_update`. A missing condition is a
  safe refusal (`validation_failed` naming each missing key, no state
  change, the loop stays off). Deactivation is always allowed with a
  reason (the safe direction).
- The generic `PUT /settings/job-registry` can no longer switch one of
  the four on; switching one off there stays allowed. Every other tick
  is unchanged, including the 9131 security-loop step-up rule.

## Prerequisites (real configuration, presence/state only)

| Loop | Conditions |
|---|---|
| `sales_readiness` | `protection_enabled`, `license_not_blocked` (not revoked/expired/superseded), `seal_and_retention_valid` |
| `ext_sync` | ERP `integration_enabled`, `base_url_https`, `secret_present`, `company_code_present` |
| `jira_sync` | Jira `integration_enabled`, `base_url_https`, `secret_present`, `project_key_present` |
| `approval_escalation` | `approval_engine_enabled`, `escalate_workdays_valid` (1–365), `approval_areas_present` |

## Wiring

`sales_readiness` already rides the hourly step behind its switch.
`approval_escalation_tick()` now also runs on the hourly step behind
its switch, under the single-operation lock. The ERP/Jira scheduled
sync passes remain with their open carriers (#3896, #3908/#3334); when
they land, their ticks are gated by these same registry rows, so they
can only ever run after this guarded activation. No new permission key
and no new settings key.

Tests: `pmis/apps/api/test/loop-activation.test.ts`.
