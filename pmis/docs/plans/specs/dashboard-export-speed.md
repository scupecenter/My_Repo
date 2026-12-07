# GET /dashboard/export: faster, same output

Source: the dashboard-perf test (1000 sites, 2 s budget, unchanged) fails on slow runners, always on `GET /dashboard/export` (medians 2.05 to 2.16 s in all three rounds, while every other endpoint stays at or under 1.5 s).

## Where the time goes
The workbook runs `dash_overview` three times (the view on screen, CW and TE; Q187). The diagnostic test of dashboard-perf shows one call at about 1.5 s, and 0.55 s of it is `dash_build_cal`: it filled the calendar table (5846 days) with one `cal_is_workday` call per day, each reading the default calendar and its weekend again (about 11 700 function calls: `cal_weekend`, `cal_default`, `cal_is_workday`).

## Change (migration 9130, no contract change)
`dash_build_cal` reads the weekend once (`cal_weekend(cal)`) and anti-joins the holidays of the default calendar. A day is a working day when its day of week is not in the weekend array and the calendar has no holiday on it: exactly the rule of `cal_is_workday` for the default calendar. The table `_dcal` keeps its columns (`d`, `is_wd`, `wd`), its rows and its unique index. Every figure of `GET /dashboard`, Project Status, the weekly snapshot and the workbook stays the same.

## Not changed
The 2000 ms budget, the median of five, the best-of-rounds helper and every assertion of dashboard-perf. No table, column, setting, permission key, grant or policy; `CREATE OR REPLACE` keeps the owner and grants.

## Tests
`dash-build-cal.test.ts`: `_dcal` equals `cal_is_workday` for every day and the running count is equal, with a holiday on a weekday and one on a weekend day (rolled back). `calendar-engine.test.ts` keeps its existing flag check. `dashboard-perf.test.ts` measures the gain.
