# PLC change and feasibility rules (carrier #3915)

Status: stored-settings wiring landed in this carrier (2026-12-14):
the plc_* keys of the change_control section of the pmo-features
settings document (migration 9690 expanded in place, mirror
byte-identical, no new migration number, table or permission key),
off by default with a kill switch; the eight locked guards cannot be
stored false (the SQL writer refuses). GET
/pmo-features/plc-change/settings reads the stored settings and POST
/pmo-features/plc-change/assess is compute-only from the stored
settings alone (the body cannot supply or widen them), writes
nothing and creates no baseline; a disabled block or the kill switch
refuses closed. Settings toggles in Arabic and English, mocks and
OpenAPI included. Live change/baseline writing, mobile surface,
checking, exact-head audit and merging remain owed. No new PR, no
closure, no force. No completion claim: the 140 PLC items and 72 acceptance
tests are reconciled item by item in the Master PLC tab, and
operational acceptance stays 0/72 until full green CI and exact-head
audit PASS on a merged carrier.

## Items with specific code in this slice

PLC-072 and PLC-073 — in
`sham/apps/api/src/pmo-features/plc-change-feasibility-rules.ts`,
proved by `sham/apps/api/test/plc-change-feasibility-rules.test.ts`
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
