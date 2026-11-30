# Time tracking (N-056)

Status: built, draft PR. Migration 0830 (db/sql 830), contract 0.15.830. Numbers to recheck at push time.

## What it does
A person starts and stops a timer on a task, or adds time by hand, and reads a weekly timesheet by task and day (My Work, Timesheet). Settings, Workflow, Time tracking: the switch (off by default), the days back a person can add or change time (default 14), and the most minutes in one day (default 960). Everything is the caller's own.

## What it does not do
No view of another person's time. No timer that starts by itself. No change to a task, a date, a cost or a permission. Capacity and cost reports are not changed in this PR; the entries are the data they can read later.

## How
- Table time_entries (user_id, task_id, work_date, started_at, ended_at, minutes, note, source, is_active). RLS: own rows only. One running timer per person (partial unique index). Removing sets is_active = false. KEEP in data_reset_plan(); pmis_reset_owner grant.
- Setting time.tracking (guarded), time_tracking_state, admin_set_time_tracking (System Admin, reason, If-Match, audit time_tracking_update).
- Functions time_list, time_start, time_stop, time_add, time_update, time_void (own rows; the API checks the task is visible first).
- Routes GET and PUT /settings/time-tracking, GET and POST /time-entries, POST /time-entries/start, POST /time-entries/stop, PATCH /time-entries/{id}, POST /time-entries/{id}/void.

## Tests
Web (TimeTracking.test.tsx), API (time-tracking.test.ts), Playwright time-tracking.spec.ts (EN, AR, 390px).
