# Gap 32: region ids are not hard-coded

Status: built in this PR (migrations 4182 and 4183, no contract path added).

## Problem
Two places accepted only region ids 1 to 7: the dashboard progress curve (`region_id` query) and the capacity plan (the `region_id` query, the crew body and the SQL door `admin_set_capacity_plan`). A region added in Lists (N-109) was refused there. Invitations, assignments, roles, delegations, SLA and the lists already accept 1 to 99.

## What changed
- `requireRegionId` (regions/region-id.ts): one or two digits, then a read of `regions`. An unknown id is an `invalid` validation problem on `/region_id`.
- Progress curve and capacity plan use it. The crew body is 1 to 99 in the API and the SQL door checks the crew region against `regions`.
- Migration 4182 replaces `admin_set_capacity_plan` with the same body; only the region check changed. Grants are re-applied as in 0666.
- Migration 4183 replaces `dashboard_share_params_ok` (dashboard share links): the region is one or two digits and a row of `regions`, not `^[1-7]$`. The function is STABLE now; grants unchanged.
- OpenAPI and schema.d.ts text for the sites `region_id` filter no longer says 1 to 7.

Regions 1 to 7 behave as before. No table, column, permission key or role.

## Not done on purpose
`REGION_CODES` display codes of the seven original regions stay (a new region shows its own code).
