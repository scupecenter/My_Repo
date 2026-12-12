# Instant report alerts (C1-6)

Status: built. Migration 10281. Instant alerts are one mode of the central notifications unit, not a
separate channel system.

## What it is

- Setting `reports.instant_alerts` (off by default): rate limit per recipient, default dwell, default
  cooldown. Changed only through the admin door (System Admin, reason, step-up, If-Match, audit).
- Subscriptions (`report_alert_subscriptions`): who follows which alert key.
- Hits are written to the one `report_alert_hits` log with mode `instant`, the one table defined by migration 0900 (#3989, merge first), shared with the scheduled
  and condition modes use. Dwell, cooldown, mute and the per-recipient rate limit are enforced before firing.
- Firing emits through `notify_emit` (kind `report_alert_instant`). The type x method matrix, personal
  preferences, quiet hours, digest and escalation of the notifications unit decide delivery by in-app,
  push, email, SMS and WhatsApp. There is no report-owned SMS/chat channel store, opt-in table, delivery
  table or recipient-preference table; those live once in the notifications unit.
- Notifications are a separate central unit, not part of Connect.

## Links, relations, triggers

| Item | Links / relations | Trigger | Output |
|---|---|---|---|
| Instant alert | report key, alert key, subscriptions, `report_alert_hits`, `notifications` | system event evaluation | notice to subscribers via the matrix methods |
| Mute | latest hit row for the alert key | admin/owner mute door | evaluations logged as muted until the mute ends |
