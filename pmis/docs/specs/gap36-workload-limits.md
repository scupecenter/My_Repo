# Gap 36: workload limits per person

Links and relations report, gap 36 (also covers the capacity part of gap 15).

## Problem
The workload view counts open and late tasks per person but has no notion of "too many". The existing capacity module (`CapacityService`, setting `capacity-plan`) is crew based, not per person.

## Decision
One setting `workload.limits` with two keys: `open_per_person` (0 to 500) and `late_per_person` (0 to 200). 0 means no limit and is the default, so nothing changes until an admin sets a value. No table, no role, no permission key.

## Behaviour
`GET /reports/workload` items gain `over_open` and `over_late`; the answer gains `limits`. The Workload page shows a chip on a row that is over. Marks only, nothing is blocked or reassigned.

## Settings
Settings > Screens > Capacity, card "Workload limits", with hover hints, reason, version (ETag) and audit `workload_limits_update`. Door: `GET`/`PUT /settings/workload-limits`, `admin.settings`.

## Migration
4132, additive: functions `workload_limits_json()` (internal, definer only), `workload_limits_get()` (the admin read door) and `admin_save_workload_limits()`. Mirror `db/sql/4132_workload_limits.sql`.
