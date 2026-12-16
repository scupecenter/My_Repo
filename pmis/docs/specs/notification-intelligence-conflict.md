# Notification intelligence residual + offline conflict owner notify (migration 12086)

Completes PLATREV-20261213-27 (notification intelligence residual) and the
remaining PLATREV-20261213-29 server side (resolution audit + owner notify)
over the one centralized notifications unit. Everything is off by default
(`notifications.intelligence`, Settings > Notifications, reason + step-up +
If-Match, audited); an admin only chooses, activates and adds data.

## Priority score
Kind weight + recipient role weight (`role_weights`, admin/member) + linked
task deadline (due date, else SLA target, else planned date;
`deadline_window_hours`/`deadline_boost`, overdue earns the full boost) +
unread/age. Every part is named in `explain`; urgent and escalation kinds
always score 100 and bypass collapse and the fatigue cap.

## Collapse, fatigue, smart send-time
Exact repeats collapse inside `collapse_window_minutes` with the count named.
Fatigue is unread-today against `fatigue_cap_per_day`, overridable per role
(`fatigue_cap_by_role`). With `smart_send_time_enabled`, a non-urgent item
inside the quiet hours (`quiet_start_hour`-`quiet_end_hour`) answers a
`suggested_send_at` at the first `send_step_minutes` step outside quiet
hours, capped by `max_defer_hours` and never past its deadline. It is a
suggestion only: delivery stays with the quiet/digest layers and nothing is
suppressed, held or rewritten.

## Offline conflict resolution
`POST /notifications/conflict-resolution` takes explicit per-field
mine/theirs/merge choices (attachment fields keep both versions), recovered
fields and the base/server versions. A moved server version or a field with
no choice is 422 and nothing is overwritten. The definer door
`conflict_resolution_notify` audits `offline_conflict_resolved` with the
choices and, when intelligence and `conflict_notify_owner` are on, notifies
the record owner through `notify_one` (the one centralized unit) with the
`conflict_dedupe_window_hours` dedupe window. The conflict queue itself
(mobile + web, per-field choices, stored `conflict_*` settings) stays with
the Field offline carrier; this door is its server audit/notify completion.

No new table, permission key or role. A pre-12086 settings body stays valid.
