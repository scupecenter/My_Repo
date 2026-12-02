# ENG-23 Shared approval engine

Contract 0.15.3000, migration 3000 (mirror db/sql/3000_approval_engine.sql, same number and name). Setting `approvals.engine`, OFF by default.
Nothing was run locally. CI is the gate.

## What it does
One record of every approval decision and one set of named stages for all approval areas. It sits beside the areas. Each area keeps its own decision
function, its own permission check and its own states, so with the switch OFF, and with it ON, every area behaves exactly as before.

- `approval_decisions`: one row per decision (area, subject, register, region, stage number, decision, from and to state, actor, note, direct-approval flag).
  Written only by the trigger `zz_approval_engine` on the table of each area, only while the switch is ON. The trigger never raises: a failure is a warning and
  the approval goes on.
- `approval_stage_defs`: the name of level 1, 2 and so on of an area, optionally for one register, with the rule label (any one, all members). It labels the
  record and the screens. It does not decide who may approve. An area with no stage defined works the same (the record carries the level number).
- Areas (function `approval_areas()`): workflow tasks, register records, snags, snag evidence, document slots, site drafts, library form templates, data reset
  requests, access requests, delay periods, structure proposals, master import intake, template import batches, email change requests, phone change requests,
  and the direct/historical approvals (admin_overrides, logged as bypass and never changed).
- Registers linked: the record carries the register key (register records, document slots, import batches) and the stage names can be set per register.

## Permission (nothing is widened)
- The decision functions and their checks are not touched.
- Both tables: row level security, one policy for pmis_definer, no grant to pmis_app. Reads go through `approval_decisions_list()`, which needs the existing
  `approvals` view permission and returns only the caller's regions. A row with no region is for an all-regions holder only.
- Writing the switch and the stages: `admin_set_approval_engine()`, System Admin or an all-regions delegate of `settings` edit, reason, If-Match, step-up,
  one audit row `approval_engine_update`.
- Data reset: `approval_decisions` goes with the sites part, like workflow_steps. Stage definitions are configuration and stay.

## Interface
SQL: `approval_areas()`, `approval_engine_cfg()`, `approval_engine_state()`, `admin_set_approval_engine(body, reason, version)`, `approval_decisions_list(area, register, subject, before, limit)`.
API (apps/api/src/approvals-engine): `GET /approval-engine`, `PUT /approval-engine`, `GET /approval-engine/decisions`. TypeScript: `ApprovalEngineService.getState`, `setState`, `decisions`.
Adding an area: one entry in `approval_areas()` and one trigger. No other change.
Web: Settings > Workflow > Approval levels, second card.

## New objects
Tables approval_decisions, approval_stage_defs. Setting approvals.engine. Trigger function approval_engine_trg(). EXECUTE to pmis_app on approval_engine_state(),
admin_set_approval_engine(), approval_decisions_list(). No new role and no new permission key.
