# PLC responsibility and decision governance (PLC-063..068)

Carrier: existing open PR #3914. Stored settings `pmo.plc.governance`
(migration 9923 extended in place, mirror byte-identical, no new table or
migration number), off by default, admin save with reason and version,
audited; a locked matrix row already stored is never removed or loosened.

- PLC-063: responsibility matrix per project, stage, gate, WBS package and
  record type — executor, exactly one accountable, consultant, informed,
  reviewer, approver. Exact scope row first, wildcard row of the same type
  as fallback; a missing row refuses closed, never an invented approver.
- PLC-064: decision by stored quorum and majority, veto only for stored
  veto roles, abstention counts toward quorum only when stored so, absence
  escalates, calls an alternate or blocks as stored; separation of creator,
  approver, executor, verifier and exception requester/granter.
- PLC-065: a declared conflict bars the vote and requires an alternate;
  delegation carries scope, decision types, validity dates and an amount
  ceiling under the stored day/amount ceilings, and no second delegation
  unless the stored settings explicitly allow it.
- PLC-066: pre-named or on-absence alternate, manual or automatic only as
  stored (automatic needs the stored absence hours), seeing this decision
  only within its scope and duration.
- PLC-067: revoking a right or delegation after submission blocks its
  holder despite the frozen snapshot — current authority is checked at
  decision time — and reassignment follows the stored target by audited
  decision.
- PLC-068: graded escalation (reminder, alternate, higher, committee or
  portfolio owner) with a deadline and reason per step; a timeout
  escalates and never approves.

Doors: `GET/POST /pmo-baseline/plc-governance/settings` and compute-only
`POST /pmo-baseline/plc-governance/assess`. The assess body carries no
matrix or policy, so none can be forged; it writes nothing. Settings >
Baseline card in Arabic and English, OpenAPI, mocks and pure-rule tests
included. No new permission key: reads need `admin.settings` view, saves
need `admin.settings` edit, and the database re-checks admin, reason and
version. Checking, exact-head audit, merging and operational acceptance
remain separate.
