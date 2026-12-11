# PMO-06: WBS + what-if + resource-levelled scheduling

## What it is

A hierarchical work breakdown structure (WBS) per site, with dependencies, the critical path, a schedule
simulation and a resource-levelled preview. The WBS is the first PMO module on `main`: no WBS code existed
before it, and no PMO code at all exists on `main` yet.

## What it reuses (not rebuilt)

- **What-if simulation (#1933, open).** The three adjustment kinds (`supply_delay`, `shift`, `extra_crew`),
  their ranges, the 20-adjustment cap, the 10/min per-user rate limit, the `overrides.reassign` grant for
  writes and the dashboard `view` for reads are the what-if engine's, applied at WBS granularity. The
  simulation itself is self-contained against `main` because #1933 is not merged: it does not call
  `what_if_run`. When a saved scenario id is passed, it reads `what_if_scenarios` / `what_if_adjustments`
  only if that table exists (guarded via `pg_class`); otherwise it answers `not_found`.
  `pmo_schedule_runs.scenario_id` is a plain `uuid` with no foreign key to the not-yet-merged table.
- **Frozen baseline (#3179 / #2958, open).** The CPM and the simulation read the approved baseline version
  in force (`baseline_versions` / `baseline_entries`, status `approved`) through `pmo_wbs_baseline`. A
  named version may be passed instead. Nothing here writes a baseline.
- **Work calendar (migrations 0017 / 3150).** Every date and duration is in **working days** on the
  default work calendar (`cal_default`, `cal_add_workdays`, `cal_workdays_between`, `cal_today`); the
  default weekend is Fri/Sat. This differs from #1933, whose shifts are calendar days; the difference is
  deliberate and is stated on every surface that shows a delta.
- **Capacity plan (migration 0666).** The level preview reads `capacity_plan_state()`: crews and skills
  per region, `days_per_week`, `utilization_pct`, `horizon_weeks`. Capacity per skill per week is the
  same formula as the Capacity screen: each crew contributes `size * days_per_week * utilization_pct / 100`
  split across its skills. Cell statuses follow the Capacity screen (`cellOf`): no demand `none`, over
  100% `over`, over 85% `tight`, otherwise `ok`; demand with no capacity is `over`.
- **Resource levelling (#795, open).** The move computation (`levelWbsSchedule`) mirrors `levelSkill`
  exactly: same shape, WBS nodes instead of tasks, the node with the most slack first (later planned
  finish, then larger effort), never past its planned finish, never overloading the target week.
- **Gantt / CPM conventions (#1533 / #1532).** Critical path, float and near-critical states follow the
  site timeline: float 0 is critical, float up to `near_days` (default 5) is near critical.

## What it builds (migration 9613)

Migration number 9613: 9612 is already taken by six parallel PMO builds (PMO-02, PMO-04, PMO-07, PMO-10,
PMO-12, PMO-13). The merge order decides the renumbering of the whole 9612 cluster; this file follows
the same renumber-at-merge rule.

### Tables

- `pmo_wbs_nodes`: one work package. `site_id`, `parent_id` (self reference, the tree), `code`
  (`^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`, unique per site among live nodes), `name` (1-120), optional
  `name_ar`, optional `milestone_code` (the link to a baseline milestone), `planned_start`, derived
  `planned_finish`, `duration_days` (1-3650 working days), `effort_days` (0-36500 person-days),
  optional `skill_code` (a skill code of the capacity plan), `status`
  (`planned` / `active` / `done` / `on_hold`), `actual_start`, `actual_finish`, `version`. Hidden via
  `removed_at`, never deleted.
- `pmo_wbs_dependencies`: one dependency between two nodes of the same site. `kind` (`FS` / `SS` / `FF` /
  `SF`), `lag_days` (-365 to 365 working days), one live edge per (`from`, `to`, `kind`).
- `pmo_schedule_runs`: journal only. One row per simulation: the site, the baseline version, the
  scenario id (when one was used), the adjustments and the result. The plan itself is never written.

Limits: a tree is at most 7 levels, a site holds at most 500 live nodes, a run holds at most 20
adjustments, a level horizon is at most 26 weeks. RLS on and forced on all three tables, `rls_select
USING (true)`, `wf_backstop` trigger, no grant to `pmis_app`; written only by the definer functions.

### Functions

`pmo_wbs_enabled`, `pmo_wbs_settings` (defaults: enabled false, levelling_enabled true, near_days 5,
max_moves 20, horizon_weeks 12), `pmo_wbs_scope` (read: dashboard view; write: `overrides.reassign`),
`pmo_wbs_baseline` (named version or latest approved), `pmo_wbs_adjust_errors`, `pmo_wbs_nodes_json`
(the tree with levels and baseline dates, plus `can_write`), `pmo_wbs_node_save` (finish derived as
`cal_add_workdays(start, duration - 1)`; `version` required on update, stale version is
`precondition_failed`), `pmo_wbs_node_hide` (refused with live children or live dependencies:
`invalid_transition`), `pmo_wbs_dependency_save` (a cycle is refused), `pmo_wbs_dependency_hide`,
`pmo_wbs_cpm_calc` (the passes; temp tables `_wbs` / `_wbe`, the `dash_build_cal` shape),
`pmo_wbs_cpm`, `pmo_wbs_simulate`, `pmo_wbs_level_preview`.

### The passes

Forward pass: a node's early start is the latest of its planned start (or today), its floor (see
adjustments) and its predecessors — FS: predecessor early finish plus lag; SS: predecessor early start
plus lag; FF: predecessor early finish plus lag, minus the node's duration; SF: predecessor early start
plus lag, minus the node's duration. Lag 0 on FS means the successor starts on the predecessor's finish
day. Early finish is start plus duration minus one, in working days. Backward pass: the project finish
is the latest early finish; late dates propagate backwards per kind; float is
`cal_workdays_between(early finish, late finish)`. Done nodes are fixed at their actual dates and carry
no float; they are excluded from the critical path. A started node keeps its actual start; only its
remaining duration can shrink.

### The adjustments (simulation)

Applied to the forward pass, in the order given, then the pass runs again:

- `supply_delay` (days 1-365, optional `from_node` code): that node and every node starting on or after
  it move later by the days. A node that already started does not move.
- `shift` (`node_id`, days -365 to 365, never 0): that node's start moves by the days. A shift on a node
  whose start is dominated by a predecessor dependency has no effect, and a started or done node never
  moves.
- `extra_crew` (`crews_pct` 1-100, optional `skill_code`): the time left from today on open nodes in
  scope shrinks by `1 / (1 + pct/100)`, rounded up to a working day. For a started node only the
  remaining duration shrinks; the elapsed part is kept.

Deltas in the result are calendar days (`sim_finish - cur_finish`); the adjustment itself is working
days. The run stores one journal row and nothing else.

### The level preview

Weeks are the Mondays from the current week, `horizon_weeks` long. A node's whole effort sits in the
week its early start falls in (the Capacity screen's convention). Nodes with no skill or no effort are
counted per week as `unestimated`. The preview carries `levelled: false` and `moves: []`; the API fills
the moves (at most `max_moves`) with `levelWbsSchedule` when the levelling setting is on. The moves are
suggestions only: nothing is applied, the person moves a node through the normal WBS save.

## Switch, permissions, settings

- Switch: `ui.features` section `pmo_wbs`, off by default. While off every `/pmo-wbs/*` route answers
  404 and the panel is hidden. Settings: `enabled`, `levelling_enabled` (default true), `near_days`
  (0-30, default 5), `max_moves` (1-100, default 20), `horizon_weeks` (1-26, default 12).
- Reads need `view` on the dashboard module, limited to the caller's regions. Saving and hiding need the
  existing `overrides.reassign` grant. No new permission key.
- The PMO type is a setting owned by PMO-13. Nothing here reads, gates on, or hard-codes a type; all
  features are available in every type.
- Audit: `pmo_wbs_node_create`, `pmo_wbs_node_update`, `pmo_wbs_node_hide`,
  `pmo_wbs_dependency_create`, `pmo_wbs_dependency_update`, `pmo_wbs_dependency_hide`.
- Data reset: all three tables go with the plan freezes (sites part).

## API

`GET /pmo-wbs/:site/wbs`, `POST /pmo-wbs/:site/wbs/nodes` (201), `PUT /pmo-wbs/:site/wbs/nodes/:id`,
`DELETE /pmo-wbs/:site/wbs/nodes/:id` (204), `POST /pmo-wbs/:site/wbs/dependencies` (201),
`DELETE /pmo-wbs/:site/wbs/dependencies/:id` (204), `GET /pmo-wbs/:site/cpm?baseline_version=`,
`POST /pmo-wbs/:site/simulate`, `POST /pmo-wbs/:site/level`. Simulate and level are rate-limited
(`pmo-wbs-run`, 10/min per user).

## Web

`PmoWbsPanel` on the Workload page, below `PlanBaselines`: site picker, tree table with level indent
and baseline dates, node add/edit form, dependency form, CPM section (finish, baseline finish, variance,
critical path, float table), simulate section (adjustment builder), level section (weekly demand per
skill, suggested moves, suggestions-only note).

## Tests

- `pmis/apps/api/test/pmo-wbs.test.ts`: switch off (404), node and dependency validation, the tree and
  its levels, the critical path in working days (root Mon 2099-01-05, 10 days, finish 2099-01-18; child
  FS, 5 days, finish 2099-01-22; 6 days, finish 2099-01-25), stale version (412), cycle (422), hide
  refused with children (409), simulation (root +5 working days moves both nodes 7 calendar days to
  2099-02-01; one journal row; the plan unwritten), unknown scenario (404), level preview (12 weeks,
  2099 nodes outside the horizon; a near-term node carried in its week).
- `pmis/apps/api/test/pmo-wbs-levelling.test.ts`: the move computation (most slack first, never past the
  planned finish, nothing without capacity, the `max_moves` cap).
- `PmoWbsPanel.test.tsx`: switch off renders nothing, site pick with tree and CPM, node save, dependency
  save with an out-of-range lag refused client-side, simulation, level moves, reader without write.

## Not done here (merge-time concerns)

- The SQL and the tests were not executed (API-only method: no local build, no local database). CI on
  the PR runs them; a re-audit is owed on the final head.
- #1933, #3179, #2958 and #795 are unmerged, so the scenario link, the baseline writer and the
  capacity levelling they carry are consumed by convention, not by call. When they merge, the scenario
  link becomes live with no code change (the `pg_class` guard).
- Migration 9613 may need renumbering with the 9612 cluster at merge time.
