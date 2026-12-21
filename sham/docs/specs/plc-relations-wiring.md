# PLC relations wiring (PLC-074..PLC-078, carrier #3916)

Compute-only doors over the existing pure rules in
`plc-relations-automation.ts`; execution stays with the one existing
door per concern. No parallel engine, no second relation store, no
new table, migration or permission key.

- `GET /pmo/plc/relations` — numbered reference, owners, guards.
- `POST /pmo/plc/relations/plan` — one operation per rule:
  report access / search visibility / notification key / audit entry /
  typed relation link (PLC-074); AI context / mobile sync / external
  staging (PLC-075); Sequence graph / workflow version (PLC-076);
  document link / contract allocation / finance entry (PLC-077);
  resource assignment / risk-to-issue / QC gate / map snapshot /
  version guard (PLC-078).

Guards: definition is not result; search hides unauthorized and
tombstoned hits before display and count; one notification per
recipient + root event + channel + template; audit append-only;
cross-project/stage typed links refused; AI proposal-only with a
source per claim; mobile conflict is a human decision; no external
write in the first release; Sequence acyclic with endpoints preserved
and frozen baselines unedited; one active workflow version per
purpose; legal hold blocks deletion; allocations never exceed the
contract value; posted finance entries are reversed, never deleted;
critical NCR blocks its gate; sensitive map geometry restricted;
version conflicts stop writes over human edits.

Plan subjects in the body are never authority: the caller right is
read live by the service. Nothing is written by either door. Live
relation writing, surfaces, checking, exact-head audit and merging
remain owed; no completion claim.
