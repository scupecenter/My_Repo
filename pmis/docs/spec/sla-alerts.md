# SLA alerts: start, attachment, clocks, warning and escalation (migrations 1560, 1561, 1562)

All off by default. Section `sla_alerts` of `ui.features` (Settings > Notifications and alerts > SLA). Alerts only: nothing changes a record, a task or a date. No new table, no new grant. The jobs are definer-only and run from the hourly `notif_policy_tick`.

- **S1 not started (1560):** `sla_not_started` to the holder and/or the Team Leads once a step has been open for `start_after_pct` (default 50) of its SLA maximum without a start. Once per opening.
- **S3 missing attachment (1561):** `sla_missing_attachment` to the holder of a started step that still lacks a mandatory attachment after `missing_after_pct` (default 80).
- **Record clock (1562):** `clocks[]` = `register_key`, `from_field` (a date), `to_field`, `days` (working days), `enabled`. Applies to current, non-voided records whose from field is a date and whose to field is empty. The due date uses the work calendar. Past the due date: `sla_record_breach` to the holder (ball in court, else creator). Once per clock run.
- **Warning (1562):** with `warn_before_breach` on, `sla_record_warning` to the holder when `warn_at_pct` (default 80) of the days have passed and the clock is not past due. For a step: `sla_task_warning` to the holder, against the SLA rule maximum.
- **Overdue escalation (1562):** with `overdue_escalate` on, `sla_record_overdue` / `sla_task_overdue` to the Team Leads of the region (else the admins) once `overdue_after_days` (default 1) past the due date. Once per clock run.
- **Issues and purchase orders:** they get an SLA only through a clock an admin configures on that register. No default clock is seeded, so a register without a clock has no SLA alert.
- **Switch:** Settings > Notifications and alerts > SLA. Each row has a hover hint; saved with a reason and an audit row (If-Match).
- **Tests:** `apps/api/test/sla-start-alert.test.ts`, `apps/web/src/pages/slaAlerts.test.tsx`.
