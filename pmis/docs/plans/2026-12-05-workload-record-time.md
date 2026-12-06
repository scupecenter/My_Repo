# Workload / capacity view + time tracking on records (I-4) — plan

Date: 2026-12-05. Migration: 4242. Review: registers best-practice review §5.7 items 21, 25 / §6.5 I-4.
Status: built (this PR: data + doors). The web Workload page is a follow-up slice reading `workload_summary()`.

## Decision

Two pieces already exist and are reused, not rebuilt:

- **Time tracking at task level** (1452: `time_entries`, weekly timesheets, Timesheet page).
  What was missing is time ON RECORDS, so this PR adds `record_estimates` (one estimate per
  record) and `record_time_entries` (one row per person, record and day).
- **Capacity planning per region+skill** (0666: `capacity.plan` setting, Capacity page).
  What was missing is the per-PERSON view across assigned records and tasks, so this PR adds
  `workload_summary(from, to, region)` — capacity from the same `capacity.plan` setting
  (`days_per_week` x utilisation, default 5 days x 100%), assigned open records (ball in court)
  with their estimates, assigned open tasks, logged minutes (records + tasks) in the window,
  load % and status with the same bands as the Capacity page (ok ≤ 85%, tight ≤ 100%, over > 100%).

## Rules

- An estimate is set by an entry holder or an admin, with a reason and an audit entry.
- Time is logged by the person who did it (the caller), never a future day, whole minutes
  0–1440, at most 720 record-minutes per person per day (the task cap in 1452 is the same
  idea). 0 minutes deletes the day's row.
- `workload_summary()` needs a region unless the caller is an admin; a non-admin needs the
  `time.view` grant in that region (the 1452 gate).
- No trigger added; no grant, role or permission key changes. Reset: both tables are
  'mixed' on the record entity (kept only when the record is kept).
