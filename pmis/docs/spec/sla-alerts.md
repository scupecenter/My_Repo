# SLA alerts: start, attachment, clocks, warning and escalation (migrations 2796, 2797, 2798)

All off by default. Section `sla_alerts` of `ui.features` (Settings > Notifications and alerts > SLA). Alerts only: nothing changes a record, a task or a date. No new table, no new grant. The jobs are definer-only and run from the hourly `notif_policy_tick`.

- **S1 not started (2796):** `sla_not_started` to the holder and/or the Team Leads once a step has been open for `start_after_pct` (default 50) of its SLA maximum without a start. Once per opening.
- **S3 missing attachment (2797):** `sla_missing_attachment` to the holder of a started step that still lacks a mandatory attachment after `missing_after_pct` (default 80).
- **Record clock (2798):** `clocks[]` = `register_key`, `from_field` (a date), `to_field`, `days` (working days), `enabled`. Applies to current, non-voided records whose from field is a date and whose to field is empty. The due date uses the work calendar. Past the due date: `sla_record_breach` to the holder (ball in court, else creator). Once per clock run.
- **Warning (2798):** with `warn_before_breach` on, `sla_record_warning` to the holder when `warn_at_pct` (default 80) of the days have passed and the clock is not past due. For a step: `sla_task_warning` to the holder, against the SLA rule maximum.
- **Overdue escalation (2798):** with `overdue_escalate` on, `sla_record_overdue` / `sla_task_overdue` to the Team Leads of the region (else the admins) once `overdue_after_days` (default 1) past the due date. Once per clock run.
- **Issues and purchase orders:** they get an SLA only through a clock an admin configures on that register. No default clock is seeded, so a register without a clock has no SLA alert.
- **Switch:** Settings > Notifications and alerts > SLA. Each row has a hover hint; saved with a reason and an audit row (If-Match).
- **Tests:** `apps/api/test/sla-start-alert.test.ts`, `apps/web/src/pages/slaAlerts.test.tsx`.

## Places covered and places left out

Covered: the Settings > Alerts > SLA tab (all keys off by default, EN and AR); the hourly `notif_policy_tick` that raises the S1 (step not started), S3 (missing attachment) and S2 (register clock, warning and overdue) notices; the catalogue kinds `sla_not_started`, `sla_missing_attachment` and the register clock kinds; notices go to the step holder and Team Leads only.

Left out, on purpose: any blocking of a step (these are notices only); a change to the approval reminder and escalation thresholds (approvals keep the ones they have); a DB-fixture test of the alert functions (the migration replay and the API settings test run in CI; the behaviour of the functions on real rows is not yet tested).

Migration 3151 puts the three SLA calls back into notif_policy_tick: 3150 (calendar engine) re-creates the tick from its 0530 text and drops the in-place patches of 1560 to 1562. Each call is added only if missing, in the same order.
