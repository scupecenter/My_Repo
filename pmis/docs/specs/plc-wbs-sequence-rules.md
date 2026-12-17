# PLC WBS / Sequence / Workflow rules (carrier #3873)

Status: item-specific rule slice landed in this carrier; SQL-door
enforcement, API surface and web/mobile surfaces follow in the same
carrier in waves. No new PR, no closure, no force, no migration in
this slice. No completion claim: the 140 PLC items and 72 acceptance
tests are reconciled item by item in the Master PLC tab, and
operational acceptance stays 0/72 until full green CI and exact-head
audit PASS on a merged carrier.

## Items with specific code in this slice

PLC-029, PLC-030, PLC-031, PLC-032, PLC-033, PLC-034, PLC-035, PLC-036,
PLC-037, PLC-038, PLC-039 and PLC-040 — in
`pmis/apps/api/src/pmo-wbs/plc-wbs-sequence-rules.ts`, proved by
`pmis/apps/api/test/plc-wbs-sequence-rules.test.ts` (pure).

## Ownership

#3873 owns WBS, dependencies and Workflow linking; PLC (#3916) owns
the stage and the project life-cycle copy, and
`plc-wbs-assignment.ts` binds a task or milestone to one stage and
one same-project package. No second WBS editor, no parallel tree,
no second workflow editor. AI/Ask is proposal + diff + draft only;
no write outside the system in the first release.

## API preview surface (PLC-031/034/035/036)

`POST /pmo-wbs/{site_id}/plc/task-context-preview` resolves the
project/stage/WBS-package context a task inherits from its origin
(stage, package, template, milestone or gate condition), refusing a
cross-project origin/package and an explicit value that disagrees
with the origin. `POST /pmo-wbs/{site_id}/plc/sequence-preview`
validates FS/SS/FF/SF links with lag/lead, the work calendar and
timezone, date constraints and per-node stage attribution, refuses
cycles, reports isolated/unreachable/ownerless nodes before
approval/publishing, and returns the critical path with float.
Both run the permission-filtered site tree read first (the
`pmo_wbs` switch and the caller's regions decide), are rate limited
per user, and write nothing: the plan is written only through the
existing WBS/dependency saves. No new permission key, table or
migration in this slice.
