# File sources (FR-4, F4)

Problem: stored files sit in three tables (document files, snag photos, company documents), each read by its own screen and endpoint, so no screen can ask "what files does this record own" in one place.

Design (additive, no permission change):
- `file_sources` (migration 0923): code, names EN/AR, owner kind (in `entity_kinds`), permission module, active flag, order, version. Seeded with `document_file`, `snag_photo`, `company_document`. Edited in Settings > Registers > File sources (names, active, order; reason, If-Match, audited as `file_source_update`). Hidden, never deleted. A new source is a new row plus its owner mapping, in a later change.
- `files_of(kind, id)`: security invoker, a UNION over the active sources of that kind. Returns name, type, size, SHA-256, upload time and scan state (via `storage_scan_states`). Never returns the storage key. Live files only (not withdrawn, not rejected).
- `GET /file-sources` lists the catalogue. `GET /files?kind&id` reads one record: the owner record must be readable (else 404); files whose module the caller lacks for the owner's region are counted in `hidden`, never described.
- No upload or download path changes. No stored object moves.
- Reset: the catalogue KEEPs.

Not in this change: the entity feature layer (FR-5), a files panel on the record, new sources.

Registers adjusted: none. Reuses: entity_kinds (FR-1), the link-types settings pattern (FR-2), the data reset plan.

## Rollout (decRC-1)

Every table that holds a stored file a record owns, and its state as a file source:

- `document_files` (owner kind `document`) - APPLIED here: seeded source `document_file`, live = not withdrawn and current.
- `snag_photos` (owner kind `snag`) - APPLIED here: seeded source `snag_photo`, live = not withdrawn and not rejected.
- `company_documents` (owner kind `company`) - APPLIED here: seeded source `company_document`, live = active with a storage key.
- `master_reconciliation_runs` / master-import uploads - NOT a record file: transient import artifacts owned by a run, not by a record of a kind in `entity_kinds`; excluded.
- `data_reset_request_files` - operational evidence of a reset request, not a record file; excluded.
- `document_task_snapshots`, `document_record_snapshots`, `document_export_jobs`, `document_texts` - generated artifacts and extracted text, not uploaded files; excluded.
- Profile/avatar images - no such stored-file table exists today; named so a future one joins the catalogue.

A new source is a new row plus its owner mapping, in a later change, per this spec. A files panel on the record is named "not in this change" here and stays with the feature-layer rows.
