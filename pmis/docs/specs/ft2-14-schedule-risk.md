# FT2-14: Monte Carlo schedule risk

Status: built in this PR (migration 8601, contract 0.15.8601). Source: Claude report 2, item FT2-14.

## What it does
The Risk tab of a site answers one question: when will this site really finish, and how sure are we? It simulates the open tasks many times and shows:
- The finish date at 50%, at the confidence level set in Settings (default 80%) and at 90%, each with its working days from today.
- The planned path (every task at its planned duration), for comparison.
- The chance of meeting a target date. The target defaults to the latest planned date of the open tasks and can be changed on the page.
- The spread of the finish as a histogram.
- The ten tasks that sit most often on the longest path (the criticality index), each linking to the task.

## How it is computed
- Tasks: every task of the site that is not approved, not applicable and not skipped. A task that is approved no longer holds anything back.
- Links: the predecessor links of the task definitions (`task_predecessors`), kept only between open tasks of the same site.
- Duration: `planned_duration_days` of the task definition, or the setting `default_duration_days` when it has none. A started task has what is left of its duration, never less than one working day while open. Gates and milestones with 0 days add nothing.
- Each run draws every duration from a triangular distribution: best case = the best-case percent of the planned duration, most likely = planned, worst case = the worst-case percent. A forward pass over the links gives the finish of the site. The generator is seeded from the site id, so the same data always gives the same answer.
- Working days become dates with the work calendar (`cal_add_workdays`, `cal_workdays_between`), so weekends and holidays follow Settings > Work calendar.

## Setting (Settings > Data > System values > Schedule risk)
Group `schedule_risk` in the existing system values catalogue: `enabled` (default off), `iterations` (200 to 20000, default 2000), `optimistic_pct` (1 to 100, default 80), `pessimistic_pct` (100 to 500, default 150), `default_duration_days` (0 to 365, default 5), `confidence_pct` (50 to 99, default 80). Saved with a reason, If-Match and the audit row `system_values_update`, like the other groups.

## Data
No table. Computed on demand, never stored. Migration 8601 only adds six rows to `system_values_catalogue()`, patched in place from the live body. No grant, role, policy or permission key. The reads use the caller's session, so the regions and rights that apply to the site page apply here.

## API
`GET /sites/{site_id}/schedule-risk?target=YYYY-MM-DD` (tag `insights`). With the setting off it answers `enabled=false`; with no open tasks, `simulated=false`.

## Screen
Phone first: percentile cards in a two column grid, a stacked histogram, a full width target field. English and Arabic, right to left aware. The histogram has a text alternative and every number is also on the page as text.

## Out of scope
Cost risk, resource limits, correlation between tasks, and a stored history of runs. Each can be added later without changing this contract.
