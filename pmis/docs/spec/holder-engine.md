# One holder and permission engine (ENG-22)

Status: draft. This file is the read-only audit (2026-12-02, origin/main at ff90cb373) and the design. Migrations for this item: 2970-2999 (max on remote tips at 16:25 was 2945, nothing at 2950+ except ENG-21's 2950).

## Audit: who is "eligible" to hold a task, snag or row (the holder engine)
| # | Where | What it does | Notes |
|---|---|---|---|
| 1 | `wf_eligible(task, kind)` (014) | users of the task's matrix cell: direct users, roles (active, `can_hold_matrix_levels`, valid now, level >= need, region, module `sites`), groups; then `wf_user_in_scope` | own copy of the role/group expansion |
| 2 | `reg_eligible_cell(cell, region, module, need)` (018, rewritten in 074) | the same expansion for any cell, with the module as a parameter; then `reg_user_in_scope(user, region, module)` | the shared form |
| 3 | `reg_eligible(record, kind)` (018) | resolves the cell of a register row, calls #2 | uses #2 |
| 4 | `qc_snag_eligible(snag, kind)` (046, 055) | resolves the snag cell, calls #2 with module `quality` | uses #2 |
| 5 | `dp_holders(region, kind)` (148) | daily plan cell, calls #2 for `daily_plan` and `sites` | uses #2 |
| 6 | `wf_has_holder`, `reg_has_holder`, `qc_snag_has_holder`, `wf_is_eligible`, `reg_is_eligible`, `qc_snag_is_eligible`, `qc_snag_holders`, `reg_entry_holders`, `reg_row_entry_holders` | thin counts and membership tests over #1 to #4 | three parallel sets |
| 7 | `rsn_eligible_users` / `rsn_holder_absent` (139) | reassignment candidates and absent holders | reads #1 and #2 results; has its own lead-region checks |
| 8 | `swl_task_eligible(task)` (084) | NOT a holder test: which tasks the site workflow lock covers | name clash only; unchanged |
| 9 | TS: `workflow/task-view.service.ts:336`, `qc/snags.service.ts:458`, `registers/registers.service.ts:583`, `matrix/matrix.service.ts`, `groups/groups.service.ts` | read `matrix_cell_assignees` directly to show or count holders | display copies of the same expansion |

Finding: #1 and #2 are the same expansion written twice. They differ only in that `wf_eligible` fixes the module to `sites` and always has a region, and `wf_user_in_scope` is `reg_user_in_scope(user, region, 'sites')` without the `region IS NULL` branch. Everything else already goes through #2.

## Audit: admin permission gates
SQL: `calc_require_admin` (016), `si_require_admin` (070), `hw_require_admin_stepup` (072), `aap_require_admin` (086), `ao_require_admin` (087), `data_reset_require_admin` (145), `guest_access_require_admin` (872), `api_tokens_require_admin` (890), on top of `app_actor_is_admin` and `app_actor_is_system_admin`. TS: `AccessService.requireAdmin` (213 references in 73 files). These gates are security code: this item does not change what any of them allows.

## Design (never widens access)
1. `wf_eligible` becomes a view over `reg_eligible_cell(cell, region, 'sites', need)`. The old body stays beside it and a guarded setting `workflow.shared_holder_engine` (OFF by default, Settings > Workflow, reason and audit like the other guarded settings) picks the engine. OFF: the old body, byte for byte. ON: the shared one.
2. Before the switch can be turned on, a function `holder_engine_compare()` runs both engines over every open task and every kind and returns the rows where they differ (expected: none). The Settings card shows that count (read-only preview) and refuses ON while it is above zero.
3. The three `*_has_holder`, `*_is_eligible` sets become one pair over the shared function, keeping the old names as thin wrappers.
4. The TS display copies call a new read-only endpoint that returns the holders from the shared function, instead of re-reading the matrix.
5. The admin gates are listed, not changed.

## Status of the build
Built in this PR (migration 2970, setting `workflow.holder_engine`, key `shared`, OFF by default):
- `wf_eligible_legacy` is the 014 body unchanged; `wf_eligible_shared` reads `reg_eligible_cell(cell, region, 'sites', need)`; `wf_eligible` picks one by the setting. A task with no region always takes the legacy body (never widens).
- `holder_engine_diff()` lists open task and kind pairs where the two differ; `admin_set_holder_engine` refuses ON while it lists any.
- API `GET/PUT /workflow/holder-engine/settings`, web card in Settings > Workflow > Approval levels (EN and AR), contract 0.15.2970, tests.
Also built (migration 2971): `holder_has` and `holder_eligible_is` over the three scopes (task, register, snag); the six has_holder / is_eligible wrappers call them when the switch is ON and run their old body when OFF. The three TS display copies of the cell-assignee list (task-view, registers, snags services) now call one helper, `workflow/cell-assignees.ts` (same query, same order; it shows configuration, not rights). `apps/api/test/holder-engine.test.ts` checks default OFF, an empty diff and wrapper equality on real data.
Not run in the builder environment: the SQL and the API tests (no database, no installed dependencies). Run them in CI before turning the switch on.
