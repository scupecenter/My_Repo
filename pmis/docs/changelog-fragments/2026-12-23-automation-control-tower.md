# Automation Control Tower, unified rules engine, silent-failure monitoring (100000)

- One unified settings door (`automation.control_tower`) over the four existing
  rule engines — automation flows, alert rules, derive rules, link triggers —
  with per-engine enable/priority; each engine keeps its own save door and
  evaluation, defaults preserve behaviour.
- Silent-failure monitoring (`silent_failure_monitor` loop): stale heartbeat /
  success for jobs, loops and automation, stale connectors; thresholds are
  settings, alerts notify System Admins through `notify_admins`, are audited,
  re-notified at most every `alert_repeat_hours`, and auto-resolve when fresh.
  A subject that never ran is unknown, never alerted.
- Automation Control Tower screen (`/admin/settings/automation-tower`,
  Arabic/English): loops/jobs/connectors/escalation/health/engines in one
  place, with enable/disable and retry through the existing runners
  (admin.settings edit, reason required, audited).
