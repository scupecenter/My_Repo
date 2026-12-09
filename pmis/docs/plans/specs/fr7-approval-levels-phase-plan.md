# FR-7: approval levels, remaining phases (draft phase plan, nothing built)

Status (checked against main 2026-12-09): 1 of 6 points executed, 5 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Phase 2 level_engine_resolve, parity test, resolve endpoint, who-can-act panel: no level_engine_resolve in code
- Phase 3 Snag kind in the same read model: not built
- Phase 4 Engines call the resolver behind levels.use_resolver: not built; needs owner decision
- Phase 5 Edit the rule from the screen: not built; needs owner decision
- Phase 6 Claim, delegate and cover from the screen: not built; needs owner decision


## What exists today
- Phase 1 (#1225, open, migration 1167): `level_engine_overview()` reads the fixed two levels and the Responsibility Matrix cells of workflow stages and registers, and Settings > Workflow > Approval levels shows how many cells use each rule (any one, all members). Read only; stores nothing; the functions that decide who may act (`wf_task_levels`, `wf_cell`, `wf_rule`, `wf_eligible`, the `reg_*` functions) are not touched. The migration header lists what phase 1 leaves out: one engine behind the task, register and snag paths, and editing the rule, claim, delegate and cover from the screen.
- Today three paths each ask the Matrix in their own way: workflow tasks (`wf_*`), registers (`reg_*`, `approval_levels`, `current_level`) and snags (register rules).

## Standing condition of the row
Original wording: "one approval/level engine". The build is staged behind the full db-security suite. Any real change to permission logic (who may approve) goes back to the owner before activation. So phase 2 (a read function and a parity test) may be built now; phases that touch approval or permission behaviour are built only as non-active drafts (default off, db-security suite green) and are activated only after the owner's decision.

## Phase plan
The phase numbers below are the author's reading of the phase 1 migration header, not wording from the row.
Each phase is one small PR, stacked on the one before, with parity tests and the same EN/AR, openapi, relations map and HANDOVER updates.
- Phase 2: one read function `level_engine_resolve(kind, ref, level)` that returns, for any task, register record or snag, the rule and the eligible people, built only by calling the existing `wf_*` and `reg_*` functions. Nothing that decides is changed. A parity test walks every Matrix cell and compares the new answer with each path's own answer; any difference fails the test. The overview of phase 1 is rebuilt on it. API: `GET /matrix/levels/resolve?kind=&ref=&level=` (admin or Matrix delegate, as the overview), plus the "who can act on this" panel on the record and task drawers (read only).
- Phase 3: the snag path is shown in the same read model and screen (same function, a `snag` kind), still read only.
- Phase 4: the three engines call `level_engine_resolve` for the eligibility check instead of their own copies, one path at a time (tasks, then registers, then snags), each behind a parity test and a setting `levels.use_resolver` (default off) so it can be turned back. This is the first phase that changes code that decides who may approve; behaviour is required to stay identical, and it returns to the owner for a decision before it is built.
- Phase 5: edit the rule from the screen. It calls the existing Matrix save (same checks, reason, audit); no new rule store. Needs the owner's decision (touches who may approve).
- Phase 6: claim, delegate and cover from the screen, calling the existing delegation and claim actions (`registers/:key/records/:id/claim`, `delegations`). No new right. Needs the owner's decision.

## Rules for every phase
No change to the Responsibility Matrix content, RLS, grants or the two fixed levels. System Admin or Matrix delegate gate for the admin screens. Every phase ships with a test that proves answers are the same as before.

## Not covered
No engine rewrite, no new level types, no per-amount limits (that is FINAL-S5, #1472), no change to delegations.

## Open questions for the owner
1. Confirm phases 4 to 6 are to be built after he sees the parity results of phase 2.
2. Should the "who can act" panel be visible to every user on their own records, or admins only?

Phase 2 build waits for #1225 to merge (or is stacked on it).

## Done (verified 2026-12-09)

- Phase 1 level_engine_overview (read only): db/sql/1167_level_engine_overview.sql
