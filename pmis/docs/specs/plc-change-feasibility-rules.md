# PLC change and feasibility rules (carrier #3915)

Status: item-specific rule slice landed in this carrier; SQL-door
enforcement, API surface and web/mobile surfaces follow in the same
carrier in waves. No new PR, no closure, no force, no migration in
this slice. No completion claim: the 140 PLC items and 72 acceptance
tests are reconciled item by item in the Master PLC tab, and
operational acceptance stays 0/72 until full green CI and exact-head
audit PASS on a merged carrier.

## Items with specific code in this slice

PLC-072 and PLC-073 — in
`pmis/apps/api/src/pmo-features/plc-change-feasibility-rules.ts`,
proved by `pmis/apps/api/test/plc-change-feasibility-rules.test.ts`
(pure): a change request assesses feasibility, scope, time, cost,
quality, risk, gates, milestones, WBS, Sequence and contracts, and
approval creates a new baseline while keeping the previous one;
feasibility is re-reviewed at every mandatory gate (continue,
modify or stop) on an updated rationale, never a copy of the
starting rationale.

## Ownership

#3915 owns change control and closure; PLC (#3916) owns the stage
and the project life-cycle copy and consumes this contract.
Finance/tolerance stays in #3914 and WBS/Sequence in #3873. AI/Ask
is proposal + diff + draft only; no write outside the system in the
first release.
