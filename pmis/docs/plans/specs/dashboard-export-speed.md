# GET /dashboard/export: why it is slow, and the test that guards the fix

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Source: the dashboard-perf test (1000 sites, 2 s budget, unchanged) fails on slow runners, always on `GET /dashboard/export` (medians 2.05 to 2.16 s in all three rounds, while every other endpoint stays at or under 1.5 s).

## Where the time goes
The workbook runs `dash_overview` three times (the view on screen, CW and TE; Q187). The diagnostic test of dashboard-perf shows one call at about 1.5 s, and 0.55 s of it is `dash_build_cal`: it filled the calendar table (5846 days) with one `cal_is_workday` call per day, each reading the default calendar and its weekend again (about 11 700 function calls).

## The fix
Migration 8613 (`8613_dash_cal_fast`, in PR #3395) makes `dash_build_cal` read the weekend once and anti-join the holidays. This PR adds no migration: it carries the test and this note only. It must merge after #3395, because the test needs the function in either form to be equal to the engine, and the speed gain comes with 8613.

## This PR
`apps/api/test/dash-build-cal.test.ts`: `_dcal` equals `cal_is_workday` for every day, and the running working-day count is equal, with a holiday on a weekday and one on a weekend day (all rolled back, repeatable read). It passes before and after 8613, so it guards the rewrite and any later change of the calendar build. `calendar-engine.test.ts` keeps its existing flag check.

## Not changed
The 2000 ms budget, the median of five, the best-of-rounds helper and every assertion of dashboard-perf. No migration, table, column, setting, permission key, grant or policy.

## Done (verified 2026-12-09)

migration 8613_dash_cal_fast on main (landed with #3395); test dash-build-cal.test.ts (landed with #3434); the 2000 ms perf budget untouched
