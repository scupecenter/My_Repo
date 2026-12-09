# Regions managed in Lists (N-109)

Status (checked against main 2026-12-09): 9 of 9 points executed, 0 open.



Decision: manage the regions in Lists like the other lists, no special setting.

## Requirement
A critical list "Regions" in Registers > Lists with add, edit of names (EN and AR), reorder and hide. Hide only. Hiding is refused while users, roles, sites, plans or vendors reference the region. Audit with a reason. Permission checks keep reading the same region ids. "All regions" means the active list.

## Design
- The ids stay integers (RLS compares integers). The table `regions` gains `is_active`, `sort_order`, `version`; ids are limited to 1..99 by a check.
- The list is the editing surface: the existing list endpoints and the Lists screen are reused (no new route, no new screen). A trigger on `list_values` writes the Regions values through to `regions`: an insert takes the next free id, an update writes names, order and the active flag, a delete is refused.
- `region_references(id)` returns the counts in sites, user assignments, role defaults, delegations, daily plans, SLA rules and warehouse vendors. A hide with any count is refused with `in_use`.
- The API validators that accepted only 1..7 accept 1..99 (about 20 places) and `RegionId` and the `region_id` parameters of the contract widen the same way. No access-check function was changed.
- `GET /regions` returns the active regions in list order; the weekly region health lists the active regions instead of a fixed 1..7.

## Connections
Registers (site region), Settings (no new setting), hub D55 (no new tile), gear and quick access (no change), links and relations (none new), rights (the existing `lists` and `fields` edit right writes the list; reading is unchanged), templates (none), auto-fill and automation (none), audit (reason on every change), data reset (no new table; the list values are reference data and are kept).

## Not in scope
Moving sites, users or plans from one region to another (done where they are edited), merging regions, deleting a region.

## N-044 (same PR)
Decision: field roles default to all regions; each user's region is assigned later in Roles and permissions; show the site count per choice. The default already holds in the seed (`roles.default_all_regions = true`) and in the role form; the new part is `site_count` on `GET /regions` and the count in the five region pickers (Roles, Assign, User, Delegation, Invite). The export picker is unchanged.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Critical list Regions in Registers > Lists (add, edit EN/AR, reorder, hide), hide only | migration 0840_regions_in_lists |
| 2 | regions table gains is_active, sort_order, version; ids limited 1..99 | 0840_regions_in_lists/migration.sql |
| 3 | Trigger on list_values writes values through to regions (insert next id, update, delete refused) | 0840_regions_in_lists/migration.sql |
| 4 | region_references(id) counts in sites, users, roles, delegations, plans, SLA rules, vendors; hide refused with in_use | 0840 migration line 19 and line 62 |
| 5 | API validators widened from 1..7 to 1..99 (about 20 places) | max(99) validators, e.g. exports/master-export.service.ts; no fixed 1..7 left found in apps/api/src |
| 6 | GET /regions returns active regions in list order; weekly region health lists the active regions | apps/api/src/regions/regions.service.ts |
| 7 | Audit with a reason on every change | list edit path through the lists audit (0840 migration, lists service) |
| 8 | N-044: site_count on GET /regions and the count in the five region pickers | regions.service.ts site_count; pickers listed in the PR |
| 9 | N-044: field roles default to all regions (roles.default_all_regions) | seed and role form, per the file; not re-run here |
