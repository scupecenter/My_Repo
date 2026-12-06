# Activity heat calendar (spec, dashboard item 9 of the 20-item list)

Status: built in this PR (migration 0803, mirror `db/sql/802_dash_activity_calendar.sql`, contract 0.15.803). Stacked on the treemap and funnel PR (item 8).

## Requirement
A heat calendar of activity: deliveries, approvals and issues per day.

## Definition (agreed with Main before the build; for the owner to review)
- Deliveries: posted warehouse receipts (`wh_movements`, kind receipt, status posted), by the day of `posted_at`.
- Approvals: tasks approved (`task_instances`, state approved), by `approved_date`. (Not read from `audit_log`: that table is for administrators.)
- Issues: issues raised (`issues`), by `raised_date`.
- Per day, last 12 months. Every count is a count of real records.

## Who sees what
Needs `dashboard.view`. Approvals follow the caller's `dashboard.view` regions. Issues also need `issues.view` and deliveries `warehouse.view`, intersected per region; a series the caller may not see has `visible: false` and is not counted or drawn. The database row-level filter applies underneath.

## What is reused
`EChart` (calendar and heatmap added to the lazy bundle), the card catalogue (patched by text in migration 0803), the dashboard controller and Access service for the region scope. No new table.

## Tests
API: `test/dashboard-activity.test.ts`. Web: `pages/dashboardActivity.test.tsx`.
