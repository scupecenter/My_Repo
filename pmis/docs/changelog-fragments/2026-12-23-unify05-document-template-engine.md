# Unified Document & Template Engine (item 05, migration 12703)

- One lifecycle for every register in front of the existing doors (templates,
  import-batches, master-import, template-mapping, engines, exports,
  pmo-exports, export_schedules); no door removed or renamed, no Excel
  seed/layout/default — the system generates templates and uploads return
  values only.
- `/document-engine` API and Data hub screen: generate, upload with security
  check, preview/diff, approve/apply transactionally, rollback, Master
  comparison, mapping/cleanup wizard preview (FR-16), export and scheduled
  exports of any export-door kind, unified jobs and audit trail.
- Complete settings from Settings > Data > Document engine (key
  `document_engine`), System Admin with reason, step-up, If-Match and audit.
- `document_engine_jobs/schedules/audit` with forced RLS, named-role policies
  and definer doors with grant-gate checks; existing permissions only.
