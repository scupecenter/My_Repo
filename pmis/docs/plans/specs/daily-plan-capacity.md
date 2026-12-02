# Daily Plan capacity limits per region and contractor (R2-9, migration 0960)

Status: built (migration 0960, mirror `db/sql/960_daily_plan_capacity.sql`).

## Requirement
A soft limit on the number of sites planned in one day, per region and per contractor. The Daily Plan shows when a region or a contractor is over its limit. The limit informs only: it never blocks an entry, never blocks the lock and never changes a row.

## Built
- One guarded setting `daily_plan.capacity` = `{max_sites_per_region, max_sites_per_contractor, regions}`. The two defaults are a whole number from 1 to 500, or null (no limit). `regions` is an optional override per region id, `{"<id>": {max_sites, max_sites_per_contractor}}`; a missing key or null inherits the default.
- Writer `admin_set_daily_plan_capacity`: System Admin or a delegate of `admin.settings` edit for all regions, a reason, If-Match, audit action `daily_plan_capacity_update`. Reader `dp_capacity_settings_json()` (any signed-in user). `dp_capacity_json(date, regions)` returns, for each region the caller may open on the Daily Plan, the sites planned that day, the limit and the contractors over their limit.
- API: `GET /daily-plans/capacity`, `GET` and `PUT /settings/daily-plan/capacity`.
- Web: Settings > Daily Plan card "Daily Plan capacity limits" (reason required, empty = no limit); the Daily Plan shows a chip per region (sites of limit, red when over) and a chip per contractor over its limit.
- Additive: no new table (the reset plan is unchanged), no permission, grant or default change beyond the three doors, nothing deleted.

## Not covered
The plan week, the "Day" page (R2-10) and the tools (R2-5) do not show the limit; they are separate follow-ups (as stated in the PR changelog entry).

## Tests
`apps/api/test/daily-plan.test.ts` (capacity limits: closed body, rights, If-Match, audit, the day against the limit) and `apps/web/src/pages/dailyPlan.test.tsx`. API tests need PostgreSQL.
