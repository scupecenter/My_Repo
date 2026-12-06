# Anomaly alerts (spec, dashboard item 6 of the 20-item list)

Status: built in this PR (migration 0801, mirror `db/sql/800_anomaly_alerts.sql`, contract 0.15.801).

## Requirement
Region progress drop, stuck site and contractor rejection spike alerts, reusing the generic alert rules and the automation of #575. Notifications only: a rule never changes a record, a state or a holder.

## What is reused
- The generic alert rules (`alert_rules`, migration 0342): the kind CHECK, `alert_rule_params_errs()`, `alert_rules_run()`, `alert_rule_notify()` (audience, templates in EN/AR, one notification per recipient), the firing journal `alert_rule_fires` and the daily job (`jobs.service`). The three kinds are patched in place at the same anchors as 0408 and 0650, so kinds added by other migrations stay.
- The Settings > Alerts > Rules screen (`AlertRules.tsx`): the form shows the params of the chosen kind, with hover hints in EN/AR.
- Data already stored: `progress_snapshots` (weekly regional progress), `sites` and `task_instances` (last change), `audit_log` (action `task_reject`) and `external_parties`. Nothing new is stored: no table, no reset-plan change, no role grant widened.

## Kinds
| Kind | Params (default) | Fires when | Period and target |
|---|---|---|---|
| `region_progress_drop` | `points` 0.1..100 (2), `days` 1..90 (7) | the latest non-global snapshot of the region (at most `days` old) is at least `points` below the snapshot `days` earlier, same weight set | working week, region id |
| `stuck_site` | `days` 1..365 (14) | an active In Progress site still has open tasks (state not approved, na or skipped) and neither the site row nor any of its tasks changed for `days` days | working week, site id |
| `contractor_rejection_spike` | `days` 1..90 (7), `min_rejections` 1..1000 (3), `factor` 1..100 (2) | tasks of an active company were returned (audit `task_reject`) at least `min_rejections` times in the last `days` days and at least `factor` times the count of the `days` days before | working week, company id |

Placeholders: region drop `{{region}}` `{{from}}` `{{to}}` `{{drop}}` `{{days}}`; stuck site `{{site}}` `{{region}}` `{{days}}`; spike `{{contractor}}` `{{count}}` `{{previous}}` `{{days}}`.

## Choices (recorded in the PR body)
- Weekly reminder while the condition holds (period = working week starting Sunday), like `link_orphans`: no daily noise.
- Audience, regions and templates are those of 0342; module of the notification: dashboard, sites and contractors.
- Rules are created by the admin; none is seeded (no default widening).
- A "return" is the L2 rejection of a task (`task_reject`), attributed to the task's external party (the company the task shows as responsible).

## Not in scope
Quality snags and register records returned by a company (only workflow tasks count); automatic fixes; AI scoring.
