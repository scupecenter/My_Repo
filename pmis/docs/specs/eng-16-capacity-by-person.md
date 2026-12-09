# ENG-16: capacity planning by person, in hours (spec, local draft)

Benchmarks: Monday.com Workload, Linear (cycle capacity), ClickUp Workload, Jira Advanced Roadmaps capacity, and the existing ISDP crew plan. The common shape is
a weekly bar per person: capacity hours against assigned estimate hours, with over-allocation flagged. Sources are listed in `eng-13-parent-progress.md`.

## Reuse (no new engine)
- #589/#653 `capacity.plan` setting, `capacity_plan_state()`, `CapacityService.cellOf` (ok up to 85 %, tight up to 100 %, over above), weekly buckets, horizon.
- #653 holder workload query (`InsightsService.workload`): who holds an open task (claimed holder), effort per task definition code.

## Behaviour
- New view "By person" on the Capacity page: rows are people, columns are the same weeks. Each cell shows demand hours, capacity hours, load % and status.
- Demand: open tasks whose holder is claimed (ball in court), by planned date else due date (late in the first week), times the effort of the task definition
  converted to hours. Unclaimed shared tasks are NOT split across eligible people (that would count them many times); they are shown as one "unassigned" row.
- Capacity: weekly hours per person x utilization %. A person with no entry uses the default weekly hours.
- Region scope and permissions are the same as `GET /capacity/plan` (sites view and reports view). A person outside the caller's regions is not shown.
- Default off: Settings > Capacity > "Plan by person" switch (`by_person.enabled`, false). EN and AR text.

## Data change needed (gated, listed to Main first)
The plan setting has no hours per day and no per-person hours. Smallest change, no table: add three optional keys to the guarded `capacity.plan` setting,
validated by `admin_set_capacity_plan`: `by_person` {enabled bool, hours_per_day 1..24 (default 8), default_weekly_hours 1..168 (default 40)}, `people` up to 500 of
{user_id uuid, weekly_hours 0..168}. Efforts stay in person-days; hours = person_days x hours_per_day.

## Not in scope
Leave, holidays, cost rates, approval or SLA changes. Roll-ups are display only.
