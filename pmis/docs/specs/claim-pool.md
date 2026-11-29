# [DRAFT-SPEC] N-097: claim a task from an open pool

Status: built in this PR (migration 0836, contract 0.15.836). Spec kept for the decisions.

## Agreed requirements
From the verified work list (N-097, source ISDP): "Engineers pick a task from a pool when the type allows." Area: Work orders. Settings location: Workflow > Workflow editor.

## Decisions and source
- Approved by Ahmed on 2026-11-28 ("يبنى كله", all 109 items; N-097 claimed and accepted 2026-11-29 00:02). Rules that apply: additive migrations only, no permission widening, hide never delete, Arabic and English everywhere, everything configurable in an existing Settings section, reuse existing mechanisms, no other platform names.
- "When the type allows" is a flag on the task definition: `task_definitions.claim_pool` (default false). It is set in the Workflow > Workflow editor task form (the general card), through the existing door `PATCH /workflow/versions/{version}/tasks/{task_code}`: same rights (System Admin or an all-regions delegate), reason, `If-Match`, step-up and audit `workflow_task_update` as every other task edit. It shows in the review screen of the draft like every other task change.
- The pool is a new bucket `pool` of My Work (`GET /me/tasks?bucket=pool`): the open tasks at an unclaimed level whose type is flagged and whose holder list includes the caller. It reuses the exact eligibility of `wf_claim` (`wf_is_eligible`, any_one levels only: an all_members level is a vote, never a claim) and the Sites region scope of My Work. The claim itself is the existing `POST /tasks/{id}/claim`, from the task drawer as before: the pool only surfaces what may be claimed, it changes no rule.
- No new table, no new endpoint, no grant, role or permission change.

## What was built
- Database (migration 0836): column `task_definitions.claim_pool boolean NOT NULL DEFAULT false`; `wf_task_definitions_json` and `admin_wf_task_update` carry it (before/after in the audit, the nothing-changes guard).
- API: `PATCH /workflow/versions/{version}/tasks/{task_code}` gains the optional `claim_pool`; `GET /me/tasks` gains the bucket `pool` (oldest level first, the same counts, search, timing and + Filter narrowing as the other buckets); `GET /settings/task-definitions` reads the flag back.
- Web: the claim pool section of My Work (its own bucket, its own count, the same rows and task drawer; claim from the drawer); the "Can be picked from the pool" checkbox of the Workflow > Workflow editor task form, shown as a change in the draft review. EN/AR keys (`myWork.pool`, `studio.claim_pool`, `change_t_pool`).
- Tests: API (`claim-pool.test.ts`: the bucket membership rule and the editor door with its audit; `f2-ball-in-court` keeps passing), web (`myWork.test.tsx`: the pool section; `studio.test.tsx`: the checkbox flow). Mock: a seeded flagged task and the pool bucket of `GET /me/tasks`.
- Relations map: unchanged (one column on the existing `task_definitions`, no new relation).
