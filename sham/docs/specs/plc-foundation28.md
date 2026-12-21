# PLC foundation28 (PLC-001..PLC-028)

Persisted completion slice on the existing PMO path carrier #3916: one typed
operation per item with real decision logic over stored hierarchical
`plc28.foundation` settings (global -> tenant -> project -> role -> user,
preview/save/rollback/export/audit), scoped records with links/events/audit,
a notification outbox with DLQ and a background trigger tick. Permissions
are the real grid per item module (templates, deliverables, approvals,
acceptance_tests, admin.settings, change_control, risks); scope is
server-derived in the database doors and a forged body scope is rejected.
Migration 12080 with identical mirror, RLS closed to the app role, no new
permission key. Web surface at `/pmo/plc-foundation`, linked from the PMO
page. The existing plc-core and plc-foundation-rules are consumed, never
duplicated; gate decisions and quorum stay consumed from their engines.

- PLC-001 one numbered adaptable reference over approval/workflow/tasks/
  notifications/permissions; no parallel engine, no second calculator.
- PLC-002 fixed separated definitions; concepts are never synonyms.
- PLC-003 PMI/PMBOK and PRINCE2 adaptable practice only, no compliance
  or certification claim; process groups are not stages.
- PLC-004 default 6-stage telecom template, each stage entry/exit/
  evidence/gate/owner.
- PLC-005 operational go-live and technical acceptance are different
  milestones with separate evidence, decision and indicators.
- PLC-006 template states; approval and publishing separate; only
  published is selectable for a new project.
- PLC-007 published template immutable; a new version with number,
  Sham fingerprint, impact class and diff preview before publishing.
- PLC-008 complete template sections (stages, gates, milestones, WBS,
  model tasks, Sequence, Workflow, fields, evidence, responsibilities,
  tolerance limits, automation and notification settings).
- PLC-009 preview list/timeline/tree; verified copy/import/export with
  no automatic publish or activation.
- PLC-010 independent project copy with source, version and fingerprint;
  later template edits never silently rewrite an existing project.
- PLC-011 customisation before approval inside locked ceilings with
  explicit permission. PLC-012 no mandatory deletion and no quorum,
  tolerance or governance floor lowered.
- PLC-013 diff visible before submit and stored in the approval pack
  with a reason per material customisation.
- PLC-014 approval freezes copy, matrix, decision path and pinned
  policy; material change afterwards is a change request.
- PLC-015 optional atomic migration to a newer template version with
  impact preview, approval, explicit mapping, previous retained and
  revalidation; failure stops everything.
- PLC-016 sites, waves and packages follow the one project plan, no
  parallel life cycle.
- PLC-017 fully defined stage. PLC-018 governed audited stage states.
  PLC-019 overlap/repeat/skip with reasoned scoped expiring waiver;
  safety and mandatory acceptance never skipped.
- PLC-020 server-checked stage start/close/reopen with current
  permission and preserved history.
- PLC-021 fully defined gate with all seven options; decision and
  quorum consumed, not recalculated.
- PLC-022 conditional pass creates owned dated evidenced follow-ups;
  open conditions stay visible to indicators and the next gate.
- PLC-023 frozen decision pack with version, fingerprint, evidence
  versions, indicators, deviations, risks and feasibility review;
  material change or new impacting evidence reopens review.
- PLC-024 missing evidence or forecast tolerance breach stops the
  transition and escalates; silence and timeout are never approval.
- PLC-025 temporary reasoned scoped expiring exception with conditions,
  risks, owner and alert; never safety, mandatory technical acceptance
  or separation of duties.
- PLC-026 gate effects only as defined, every effect recorded,
  compensation by a new decision and never by deleting a decision.
- PLC-027 flexible milestone count, one stage, owner, planned/forecast/
  actual dates, criteria, evidence and weight.
- PLC-028 milestone verification independent of task completion;
  executor, verifier and approver separated.

Checking/audit/CI on the exact head, merging and operational acceptance
remain separate.
