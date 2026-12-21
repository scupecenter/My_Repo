# PLC requirement trace, generated charter, handover/closure (carrier #3916)

PMI/PRINCE2 core wave topics 1, 3, 4, 5, 6, 10. No new PR, no closure,
no force. No completion claim for Total 426: this slice is code on the
existing carrier; checking, audit and merging remain separate.

## Ownership (one owner per concern, no parallel engine)

- Topic 1 traceability (PLC-029/072/076/077): `plc-requirement-trace.ts`
  in #3916 owns the typed chain only. WBS/Sequence stay in #3873, change
  control and new baselines stay in #3915, document/contract/finance
  versions stay with their owners (PLC-077).
- Topic 3 handover/closure (PLC-005/022/025/048): readiness assessment in
  the same module; the closure decision itself stays in #3915.
- Topic 4 generated charter (PLC-023/044/073): generated view over the
  frozen decision pack; never edited in place.
- Topic 5 tailoring (PLC-007/010-015): already in
  `plc-foundation-rules.ts` and `plc-template-wiring.ts` (immutable
  published template, independent project copy, customisation inside
  locked floors, diff with reasons, freeze, atomic migration). Not
  rebuilt.
- Topic 6 configuration management: conditional candidate **deleted, no
  new count**. Proven covered by pinned template version + fingerprint
  (PLC-007), frozen copy/policy (PLC-014), approved-change baselines
  (PLC-072) and one current document version with approval pinning a
  version (PLC-077), plus hierarchical stored settings with versions and
  rollback (plc28 doors). The pinned set is exposed as one
  `configurationBaseline` snapshot on the trace chain; no second
  configuration engine.
- Topic 10 official templates: PLC context only, the existing
  `plc-template-wiring` catalogue (PLC-004/006/008). Not rebuilt.

## API

- `GET /pmo/plc/trace` — topics, owners, relations, settings defaults,
  locked guards.
- `POST /pmo/plc/trace/plan` — `assess_trace`, `version_change`,
  `generated_charter`, `handover_closure`. Strict body (chain subjects
  only, never authority); caller right read live; settings from the
  stored plc28 hierarchy (global -> tenant -> project -> role -> user,
  `trace` section of `plc28.foundation`). With `persist: true` the run is
  saved through the existing plc28 record doors (scoped record, typed
  links to requirement/WBS/task/evidence/decision/change, events, audit)
  under the real `module.action` grid, with optional unified-centre
  notification. The plc28 trigger tick and outbox/DLQ already exist.

## Rules proven by tests

`sham/apps/api/test/plc-requirement-trace.test.ts`:

1. Complete chain: approved requirement + version -> stage/gate ->
   WBS/task -> verified evidence/test -> acceptance decision.
2. Every missing link is named as a gap, never hidden.
3. Version change via approved change request: prior acceptance decision
   preserved exactly, old evidence flagged for re-review, **nothing old
   counts for the new version**, new acceptance required.
4. Locked settings cannot be relaxed by a stored layer (old evidence
   counting, go-live substituting acceptance, silence as acceptance,
   charter edited in place, AI/mobile approving).
5. Charter issuable only with owner, scope and an updated feasibility
   review (PLC-073); generated only, change route is #3915.
6. Requirement -> acceptance -> handover -> closure: operational go-live
   and technical acceptance are separate milestones with separate
   evidence (PLC-005); open conditional-pass conditions (PLC-022), live
   exceptions (PLC-025; safety/acceptance/separation never excepted) and
   missing benefits follow-up block closure readiness.

## Automation, reports, AI/Ask, mobile

Triggers: version approved opens the chain; evidence verified re-assesses
and notifies the decider; version changed flags re-review and opens
change impact; acceptance decided updates gate pack and handover
readiness (never auto-closes); re-review overdue escalates (expiry never
approves). Notifications: unified centre, channels from settings.
Reports: traceability matrix by stage/gate/WBS, evidence re-review
ageing, handover/closure readiness. AI/Ask: read-only explanation and
proposal, never approves. Mobile: view chain and capture evidence,
never approves a gate, acceptance or closure.

## Remaining (honest)

Web/mobile surface binding for the trace endpoints, OpenAPI contract
entries, and CI on the exact head are not claimed here; the carrier was
already `dirty` (mergeable=false) and its checks were not green before
this slice.
