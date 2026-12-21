# Project Life Cycle foundation rules (carrier #3916)

Status: item-specific rule slice landed in this carrier; SQL-door
enforcement, API surface and web/mobile surfaces follow in the same
carrier in waves. No new PR, no closure, no force, no migration in
this slice. No completion claim: the 140 PLC items and 72 acceptance
tests are reconciled item by item in the Master PLC tab, and
operational acceptance stays 0/72 until full green CI and exact-head
audit PASS on a merged carrier.

## Items with specific code in this slice

PLC-002, PLC-003, PLC-006, PLC-007, PLC-008, PLC-009, PLC-011,
PLC-012, PLC-015, PLC-016, PLC-017, PLC-018, PLC-019, PLC-020,
PLC-021, PLC-022, PLC-024, PLC-026, PLC-041, PLC-042, PLC-044,
PLC-045, PLC-048, PLC-049, PLC-051, PLC-054, PLC-058, PLC-059,
PLC-060, PLC-061, PLC-062, PLC-063, PLC-064, PLC-065, PLC-066 and
PLC-068 — in `sham/apps/api/src/pmo-path/plc-foundation-rules.ts`,
proved by `sham/apps/api/test/plc-foundation-rules.test.ts` (pure).

## Ownership

PLC owns the numbered life-cycle template/version and the
per-project copy. The core slice (`plc-core.ts`) is consumed, never
duplicated. Gate decisions stay on the merged gate engine, quorum
on the merged policy engine, WBS/Sequence/Workflow in #3873,
finance/tolerance in #3914, change/closure in #3915, risk in #3869
and notifications centralised in #3889. AI/Ask is proposal + diff +
draft only; external data is governed read; no write outside the
system in the first release.
