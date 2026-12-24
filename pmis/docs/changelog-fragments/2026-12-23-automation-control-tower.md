# Automation Control Tower, unified rules engine, silent-failure monitoring (99962)

- One declared settings key (`automation.control_tower`, written through the
  one settings-engine door) over the four existing rule engines — automation
  flows, alert rules, derive rules, link triggers — with per-engine
  enable/priority; each engine keeps its own save door and evaluation,
  defaults preserve behaviour.
- Silent-failure monitoring (`silent_failure_monitor` loop): stale heartbeat /
  success for jobs, loops and automation, stale connectors; thresholds are
  settings, alerts notify System Admins through `notify_admins`, are audited,
  re-notified at most every `alert_repeat_hours`, and auto-resolve when fresh.
  A subject that never ran is unknown, never alerted.
- Automation Control Tower section on the existing Automation screen
  (`/admin/settings/alerts/automation`, Arabic/English; the old
  `/admin/settings/automation-tower` link redirects there):
  loops/jobs/connectors/escalation/health/engines in one place, with
  enable/disable and retry through the existing runners (admin.settings
  edit, reason required, audited).
