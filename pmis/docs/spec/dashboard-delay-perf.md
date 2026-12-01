# perf(dashboard): the delay card looks its periods up once per call (migration 1365)

Status: BUILT in this PR (DB-P10c, part 2 of the dashboard time work after #1403). Product: Telecom Site Delivery Workspace. Non-AI, additive.

## Why
After #1403 (partial credit read once), the diagnostic of PR #1401 (CI run 46568585092) still showed `dash_sec_delay` at about 340 ms self time per call on 1000 synthetic sites. Its statement makes one row per late working day of each late task (CTE `dy`), and three small lookups ran again for each of those rows.

## What this PR changes
Migration 1365 patches the stored text of `dash_sec_delay(date)` (as 0959 and 1360 do; owner and grants stay):
- `susp` (approved suspensions with the first resumption after each) and `eff` (approved delay periods) become `MATERIALIZED`: computed once per call.
- The proposed periods, read from `task_delay_periods` once per day row, are read once into a small CTE `prop` with the same filter (`voided_at IS NULL`, status `proposed`, tasks of `lt`), and the per-day test reads it.
- Only the plan changes. Same rows, same tests, same order, so every figure is the same. Idempotent; raises when the stored text has not the expected shape. Mirror `db/sql/1365_dash_delay_perf.sql`, identical.

## Not changed
Security and permission logic, grants, SECURITY DEFINER, every figure, the 2000 ms budgets, the assertions and rounds of dashboard-perf, CI configuration, the data model.

## Tests
`test/dashboard.test.ts`, "dash_sec_delay looks its periods up once, with the same result (1365)": the text is the patched one; in one rolled-back transaction `dash_overview` is called with the migrated text and with the old text put back, and the `delay` sections are identical.

## Not claimed
The gain is measured on CI after the push (median of the dashboard and export timings against #1403). If the plan shows the cost is elsewhere (for example the day rows themselves), the result is reported as it is and no budget is moved.

## Rollout
- Applies to: every caller of `dash_overview` with the delay section (GET /dashboard, /dashboard/export, snapshots, project status), always, with no option: the figures do not change.
- Does not apply: any setting, permission or screen. Nothing is automatic or optional.
