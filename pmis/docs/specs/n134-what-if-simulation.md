# N-134 What-if schedule simulation (spec)

Status: draft PR. Switch: Settings > Screens > Interface > "What-if simulation" (off by default). Migrations 2680 (switch) and 2681 (scenarios).

## Purpose
A planner tests a change on a sandbox copy of the plan (a supply delay, a shift of one milestone, extra crews) and reads the effect on the end date of each site, each region and the portfolio, before approving anything. The real plan is never written.

## Model
- Start: a frozen plan (0621, `plan_freeze_rows`) or, with none chosen, the approved baseline in force (`baseline_entries` of the latest approved version, the same rule as a freeze).
- Per site and milestone: baseline date; actual date when the milestone task is approved (as in `plan_freeze_report`); current expected date = actual, else the later of baseline and today.
- Adjustments (at most 20, applied in order, open milestones only, a done milestone never moves):
  - `supply_delay`: days 1..365; optional region, site, from-stage (per site, that stage and the ones after it by baseline date).
  - `shift`: site, milestone, days -365..365 (not 0); that milestone and the later open ones of the site, never earlier than today.
  - `extra_crew`: crews_pct 1..100; optional region, site; the time left from today shrinks by 1 / (1 + pct / 100), rounded up to a day.
- Result: site end = latest milestone date. Per site, per region and portfolio: current end, simulated end, change in calendar days, change against the baseline end; 50 sites that move most.

## Rules
- Reads: view on the dashboard module, regions of the caller. Saving or hiding a scenario: the existing `overrides.reassign` grant (regions limited to the grant; a System Admin has all). No new permission key.
- A run stores nothing. A saved scenario stores name, note, chosen plan, region, its adjustments and the headline of the last save. Hide, never delete. Version check on change (412). Audit: `what_if_scenario_create`, `what_if_scenario_update`, `what_if_scenario_hide`.
- While the switch is off the screen is hidden and every `/what-if/*` route answers 404.
- Data reset: both tables go with the plan freezes (sites part), adjustments first.

## Interface
Workload page, below the plan baselines: start-from choice, adjustment builder, adjustment chips, Simulate, four result tiles, region table, sites list, saved scenarios. Works on phones (stacked grid, wrapping chips). English and Arabic, RTL.

## Not in scope
Resource levelling, critical path, dependencies between milestones, cost. Extra crews are a percentage of capacity, not named crews.
