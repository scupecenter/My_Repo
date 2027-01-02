# PLC surfaces15 (PLC-126..PLC-140)

Persisted completion slice on the existing PMO path carrier: one typed
operation per item with real decision logic over stored hierarchical
`plc15.surfaces` settings (global -> tenant -> project -> role -> user,
preview/save/rollback/export/audit), scoped records with links/events/audit,
a notification outbox with DLQ and a background trigger tick. Permissions
are the real grid per item module (admin.settings, deliverables, dashboard,
reports, messages, contract_boq, library, roles, approvals, audit); scope is
server-derived in the database doors and a forged body scope is rejected.
Migration 12075 with mirror, RLS closed to the app role, no new permission
key. Web surface at `/pmo/plc-surfaces`, linked from the PMO page.

- PLC-126 settings catalogue: 16 categories, precedence, locked higher
  level cannot be relaxed, unresolved conflict blocks.
- PLC-127 creation surface: web/mobile/portfolio/my-drafts/review-queue,
  preview before import/submit, owner+scope required to submit.
- PLC-128 in-project surface: stage, next gate blocked by missing
  evidence, critical path, next milestone.
- PLC-129 dashboard/PMO/PMIS/portfolio: health from overdue gates and
  milestones, deviation, risks, QC, decisions due; role-scoped sections.
- PLC-130 report/search/notification/audit: definition version, schedule,
  snapshot, lineage, authorized-only export, deep link, before/after.
- PLC-131 Connect/Mobile/Field: message converts to task/decision only by
  explicit authorized action; offline queue sync state.
- PLC-132 domain context: stage/gate/WBS banner on contract, finance,
  resource, risk, issue, QC, map, document and Ask records; reference only.
- PLC-133 retention: legal hold blocks destruction; approved destruction
  with certificate and signature fingerprint after retention; read-only archive.
- PLC-134 permissions: per-action, per-scope-level, server-checked on UI,
  search, export, API, AI and external surfaces.
- PLC-135 membership/share: membership never grants gate approval;
  external sees only what is published to them; expiring audited links.
- PLC-136 mobile full surface: offline drafts/evidence only, never
  approve/activate/publish/gate-decision offline.
- PLC-137 encrypted local draft: user/device bound, expiry, fingerprint,
  location only with consent, reconnect revalidation, no silent send.
- PLC-138 local conflict: Diff required, per-item sync status, partial
  failure never announces batch success, idempotent resume.
- PLC-139 metrics: stage/gate/milestone progress and deviation, mixed
  versions warned, drafts excluded from operational portfolio metrics.
- PLC-140 search/export/API/Webhook: permission and sensitivity checked,
  signed events, replay has no duplicate effect, no external write in the
  first release.

Checking/audit/CI on the exact head, merging and operational acceptance
remain separate.
