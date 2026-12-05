# One approval level resolver (U-01, FR-7 phases 2 and 3)

## What it is
`level_engine_resolve(kind, ref, level)` (migration 3913) answers, for a workflow task, a register record or a snag, and a level (entry, review, approve): the deciding cell, its rule and the eligible people. It only calls the functions that already decide: `wf_cell`, `wf_rule`, `wf_eligible`, `reg_cell`, `reg_rule`, `reg_eligible`, `qc_snag_cell`, `qc_snag_eligible`. `GET /matrix/levels/resolve?kind&ref&level` exposes it.

## Rules
- Read only. No new table, role or permission key. No change to the Responsibility Matrix, RLS, grants or the two fixed levels.
- Gate: System Admin or a delegate of the Responsibility Matrix (same as `GET /matrix/levels`).
- Bad kind, level or id answers 422.

## Tests
`apps/api/test/level-resolve.test.ts`: the gate, the 422 cases, and a parity walk that compares the cell and rule with each path's own function for existing tasks, register records and snags. Nothing was run locally; CI is the gate.

## Phase 4: the switch (migration 3914)
Setting `levels.use_resolver` (default off). When on, `wf_is_eligible`, `reg_is_eligible` and `qc_snag_is_eligible` read the people through `level_engine_people`, which calls the same `wf_eligible`, `reg_eligible` and `qc_snag_actors`, so the answers are identical on and off. Off restores the direct calls at once. Set with `PUT /matrix/levels/resolver` (System Admin, reason, If-Match, audited as `level_resolver_switch`); read with `GET /matrix/levels/resolver`.

## Phases 5 and 6 (web)
Settings > Workflow > Approval levels gains the switch, a rule editor for the approve level of a row default (calls `PATCH /matrix`, so the Matrix checks, reason, step-up and audit apply, and the assignees are sent back unchanged) and a "who can act" panel with links to the record page (claim) and the Delegation screen (cover). No new right.

See docs/plans/u01-level-resolver-plan.md.
