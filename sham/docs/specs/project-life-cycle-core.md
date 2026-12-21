# Project Life Cycle core — vertical slice (carrier #3916)

Status: rule core landed; SQL doors, API surface and web/mobile surfaces
follow in the same carrier in waves. No new PR, no closure, no force.
No completion claim: 140 PLC items and 72 acceptance tests are reconciled
item by item in the Master PLC tab; this slice proves the core rules only.

## Ownership

PLC owns the numbered life-cycle template/version and the per-project copy
(stage + version). It consumes existing engines: gate decisions
`pmo_stage_gate_decide` (merged #3871), quorum (merged #3528), projects and
membership (merged #2488), WBS/Sequence/Workflow linking (#3873, binding
contract only, no second editor), finance/EVM (#3914), change/closure and
results reading (#3915). #3807 is outside the core; #895 is conditional;
#3799/#4015/#3889 are separate from the core proof except a contract that
cannot complete without them. AI/Ask is proposal + diff + draft only;
external data is governed read; no write outside the system in release one.

## Vertical slice

1. Published template -> draft project copy. Default telecom template has
   6 stages (intake/feasibility, initiation/planning, design/readiness,
   execution/integration, test/operate/handover, closure/benefits), each
   with entry/exit evidence, a gate and an owner. A draft template cannot
   be chosen (PLC-T02). Operational go-live and technical acceptance are
   different milestones.
2. Preview diff, then submit freezes copy version, resolved settings
   matrix and decision path with a fingerprint (SHA-256 technical
   signature; user-facing Sham fingerprint). Re-submit is idempotent.
3. Decision on the existing gate engine + quorum; creator never approves
   own copy (PLC-T29); decider right is checked current at decision time,
   so a right revoked after submit blocks approval despite the snapshot.
4. Activation is separate from approval: no copy, no activation (PLC-T01);
   approved-not-activated stays out of execution, switcher and indicators
   (PLC-T27/T28); activation needs owner, WBS link and gate decision.
5. Task/milestone binds one stage + one same-project WBS package
   (PLC-T18); cross-project assignment is refused.
6. One confirmed event, one notification, one audit row per transition
   through `plc-event-contract.ts` in this carrier; redelivery duplicates
   nothing (PLC-T26).

## Settings precedence per category

Levels: system, organisation, portfolio, project type, project, stage,
WBS package, record type. Modes: most-specific wins; mandatory at any
level is mandatory; tolerance caps narrowest wins; retention longest wins
with legal hold blocking destruction; permissions intersect (AND);
numbering/identity, offline/mobile and external/AI are system-only;
sensitivity masking strictest wins. A locked higher constraint is never
loosened below; the refusal names the locking source. Two policies in
conflict with no declared precedence stop the submit and show both
sources and values; nothing is chosen silently.

## Proof

`sham/apps/api/test/plc-core.test.ts` (pure) proves template->draft,
draft-template refusal, preview diff, precedence modes, locked refusal,
conflict stop with both sources, submit freeze idempotence, creator and
revoked-right decision guards, separate activation and assignment rules.
Database doors, API, web and mobile surfaces, and the remaining PLC items
and acceptance tests proceed in waves inside the existing carriers, each
merge gated on full green CI and exact-head audit PASS.
