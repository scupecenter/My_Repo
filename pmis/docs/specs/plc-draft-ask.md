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
