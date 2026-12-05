# Timer notices and "next due after previous closed" (ENG-4 follow-up, item 29)

Status: built locally (notices: migration 1472; after-close field: migration 1474, `pm_schedule_gates_json`, setting `after_close_days`). Approved by Ahmed 2026-12-01 17:58:01 (30-item list, item 29) and 17:59:28 (held parts), relayed by Main. Local branch, no push until ordered. Migration number from 1472 upward, re-scanned at push.

## 1. Notices (off by default)
- Setting: `pm.auto.notify` beside the `pm.auto` switch (Settings > Screens > Preventive maintenance), own EN/AR label and hover hint, default OFF. Saved by the existing `admin_save_pm_auto` (patched in place: same signature, same grant, no new EXECUTE).
- When on: a skipped timer run notifies the schedule owner and every active System Admin (kind `pm_skipped`, link to the schedule settings, once per schedule per skipped day); a created draft notifies the owner (kind `pm_draft`, link to the record).
- Written by `pm_schedule_mark_generated` (already granted, SECURITY DEFINER), patched in place, so the app gets no new grant and no new write path. Writes through the same notifications table and the policy that already decides channel and digest; nothing is sent outside the existing notification policy.
- The notification kind list gets the two kinds (a CHECK/enum widening, additive only), recorded in the migration.
- Failure to notify never fails the run (the draft or the skip record stands).

## 2. Optional "next due N days after the previous one closed"
- A schedule gets an optional `after_close_days` (1 to 365), kept in the same schedule JSON (no new table or column), validated in `admin_save_pm_schedules` (patched in place). Empty keeps today's behaviour (fixed interval).
- With it set, the due date is not moved when a draft is made. A schedule is due only when its last record is closed and `closed_on + after_close_days` is today or earlier; while the last record is open the timer skips silently (no skip notice, it is waiting, not failing). The button follows the same rule and says why when it is not yet due.
- "Closed" is the register's own terminal state of the record (read, not redefined).
- Settings: one number field per schedule with a hover hint, EN/AR.

## Excluded
Any fallback to another person, any new table, role or RLS, any grant outside the settings-door functions, changes to the manual button for schedules without the field.

## Rollout
Applies to schedules with an owner once `pm.auto` is on; notices only when `pm.auto.notify` is on; the field only on schedules where it is set. Off by default.

## As built (migration 1474)
`after_close_days` is validated in `admin_save_pm_schedules` (whole number 1 to 365, patched in place). `pm_schedule_gates_json()` (read only, settings reader, EXECUTE to pmis_app) returns per schedule `waiting`, `due_from`, `due_now`. Closed = no version of the record's entity is open (entry, in_review, in_approval); the day is the latest approved_at or voided_at plus the days. The list, the button (409 "Waiting for the previous draft to be closed.") and the timer all read `due_now`; the first draft of a schedule still follows `next_due`. A deleted record does not hold the schedule back.
