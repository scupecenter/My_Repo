# PLC draft Ask: presence, context, proposals, Diff, permissions, RLS, limits (11 items)

Items: PLC-106 PLC-107 PLC-108 PLC-109 PLC-110 PLC-111 PLC-112 PLC-113 PLC-114 PLC-115 PLC-116.

- Surface in its place: route `ai/plc-draft-ask`, linked from the Ask panel
  header; API under `ai/design48/plcask11` (surface/settings/records/run/tick).
- One typed operation per item: clearly visible Ask during draft creation
  (wide web fixed header entry + contextual panel; mobile/Connect restricted
  entry + bottom panel; never floating over tables/forms/maps), Ask settings
  (show/position/size/shortcut/excluded surfaces/capability) with project,
  PLC version, stage and WBS context always visible before any proposal,
  minimal authorised context pack (project/state/type, PLC version, base
  hash, stage/gate, WBS path/children/dependencies, template, selected rows,
  language/RTL, calendar, currency, classification, sensitive fields masked),
  draft proposals (template alternatives with copy reason, stages,
  milestones, WBS, tasks, sequence, qualified owners, dates, risks, gaps,
  contradictions), per-proposal evidence (before/after, reason, sources,
  confidence, date and critical-path impact, warnings, version fingerprint,
  expiry; incomplete evidence blocked), multimodal input (text/voice editable
  before send, image/document extraction location+confidence, embedded
  instruction flagged as data and never executed), mandatory Diff with
  accept/reject per hunk and partial acceptance, permission/fingerprint/
  dependency revalidation before apply and version-conflict stop with no
  overwrite, apply to an internal draft only with authorised acknowledgement,
  Undo and source/user record (rejection changes nothing), separate Ask
  permissions (ask-read, propose, draft-edit, PLC approve, PLC activate,
  per-connector external read; revocation after preview blocks apply),
  tenant/project/version/WBS/sensitive-field RLS with membership required and
  revocation stopping session, pending proposal and context cache, and hard
  AI limits (never send, approve, activate, publish, lock a baseline, create
  a live task or commitment, delete, grant permission or write externally).
- Stored hierarchical settings `ai48.plcask11`
  (global/tenant/project/role/user, preview/save/rollback/export/audit),
  scoped records with links/events, notification outbox with DLQ, background
  trigger tick. Real permission grid (ai module.action), server-derived
  scope; request-body scope/permissions are rejected.
- Migration 12074 (idempotent ai48 core, RLS forced, doors only) with
  byte-identical mirror `db/sql/12074_ai48_plcask11_persisted.sql`.
- Also fixes the search14 controller service import path on this carrier.
- Acceptance/integration/RLS tests pushed. Checking/merging and operational
  acceptance remain separate.

## Project-initiation assistant (12114)

Inside the one Ask, no parallel engine: Ask assists in every initiation
topic and inside the project — business case, documents, plans, task,
milestone, workflow, WBS, sequence, risk, resource, quality,
communications. It reads authorised context only (Ask switch, dashboard
view scope, server-derived roles/grants; request-body roles/permissions are
rejected) and proposes the correct place (the topic's record-owner module),
values, required attributes, relations, owner, dates, dependencies and
evidence as a Draft with mandatory Diff/preview, sources, and copied claims
separated from inference. `POST /ask/initiation-proposal` runs
propose/review/edit/approve/reject/undo under the role+permission matrix
(dashboard create/edit/approve grants; approver/reviewer roles from
settings); only on approval does it return an official-entry instruction
for the record owner — Ask never commits, sends, activates or changes
evidence before an authorised human. Idempotency keys make a repeated
approval a duplicate, never a second entry; undo exists only before
approval; every decision is audited. Complete settings in
`ask.features.initiation` (enabled, topics, evidence/diff/separation/review
requirements, approver/reviewer roles, idempotency, undo, audit, max
proposals), off by default, saved through the existing
`admin_set_ask_features` door (migration 12114, which also lets
`experience.visibility` pass that door).
  This is the wired door/settings/lifecycle for the INIT-AI fully-supporting
  draft contract (`plc-ask-draft-contract.ts`, incl. creator-cannot-approve
  and role governance 318-320), not a second draft engine.
