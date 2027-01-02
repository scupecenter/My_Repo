# Milestone weight, display only (M5-2)

## Decision (28 / D1)

A milestone can carry an explicit weight (percent, 0–100, in a named group), set in a
draft version by a user with the `weights/edit` right. The weight is **display only**:
it never enters progress math. The editor labels it "display only, does not enter
progress" and warns when it differs from the sum of the milestone's counting task
weights — a warning, never a block.

- **PMO progress and EVM keep using task weights** until the computational version
  lands. No progress function, no EVM function and no publish gate reads the
  milestone weight.
- The publish gate reads task weight groups alone: a milestone weight can never
  block or pass a publish.

## What ships (migration 10030)

- `stage_definitions` gains `counts_in_weight`, `weight_value` (0–100) and
  `weight_group` (up to 20 capitals, digits, `_` or `-`).
- `wf_milestone_weight_items(version)` lists every milestone with its weight and
  with `task_weight_sum` / `task_weight_tasks` — the sum and the count of the
  weights of the milestone's counting tasks.
- `admin_wf_milestone_weight(version, etag, milestone, counts, weight, group,
  reason)` sets the weight in a draft (same right, reason, ETag lock, no-op rule
  and audit as the task weight, `workflow_milestone_weight`).
- The draft cloner copies the weight columns to the next draft, and the version
  JSON lists each milestone's weight next to its task-weight sum.
- API: `PUT /workflow/versions/{version}/milestones/{milestone}/weight` and
  `GET /workflow/versions/{version}/milestone-weights` (contract 0.15.10030).
- The Studio milestone form shows the weight card; the milestones list shows the
  weight column. Both are display only.

Spec migration 1962 was renumbered to 10030 (wave-0 migration block 10030–10039,
collision guard, Dec 2026).

## Deferred to a later stage (plan, not reserved)

The **computational version** of the milestone weight is a later, named piece of
work: the milestone weight is then derived by default from the sum of its counting
task weights, enters `wf_weight_totals` and the publish gate, and PMO progress and
EVM read it. Until that work lands, task weights are the only weights that count.
