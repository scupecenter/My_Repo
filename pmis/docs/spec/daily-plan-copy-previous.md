# ENG-4: copy the previous working day's plan (migration 1473, contract 0.15.1473)

Owner decision 2026-12-01 16:40 (engine reuse, ENG-4; confirmed by Ahmed's own message at 16:40:27 and relayed by Main). The design answers B (what recurs) and C (trigger) are still open; this step is the daily-plan part only and is a button, no timer.

## What it does
Settings > Screens > Daily Plan gets one switch, off by default (`daily_plan.copy_previous`, own save with reason, If-Match, audit `dp_copy_update`). While on, the Daily Plan shows "Copy previous day" on each unlocked plan the person can edit. The button calls `POST /daily-plans/{date}/regions/{region_id}/copy-previous` (db function `dp_copy_previous`).

## Rules
- Same right as adding a site: L1 of the region or a System Admin, unlocked day, version check (the existing `dp_for_change` and `dp_require_entry`). No new right, no grant, no RLS change.
- Source: the previous working day of the region (`cal_add_workdays(date, -1)`, the work calendar already used by the plan). A locked source uses its frozen rows.
- Adds the sites that are not yet in the day, as rows added by hand, with their Reason and Remark. The manual column values are not copied.
- Skipped: sites already in the day, sites the person removed from the day, sites no longer active, sites moved to another region.
- Nothing is locked or sent. The rows are a draft: L1 reviews, changes or removes them like any row (each change audited).
- Audit: one row `daily_plan.copied_previous` with the counts and the source date.

## Not in this step
Recurring Issues-register records (reusing pm-schedules) and an hourly timer wait for the owner's answers B and C.

## Rollout
Applies to Daily Plan (all regions) once the switch is on. Does not apply to the Daily Progress table, locked days, or any other plan screen. Off by default; nothing changes until a System Admin turns it on.
