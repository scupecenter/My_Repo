# File sources (FR-4, F4)

Problem: stored files sit in three tables (document files, snag photos, company documents), each read by its own screen and endpoint, so no screen can ask "what files does this record own" in one place.

Design (additive, no permission change):
- `file_sources` (migration 0923): code, names EN/AR, owner kind (in `entity_kinds`), permission module, active flag, order, version. Seeded with `document_file`, `snag_photo`, `company_document`. Edited in Settings > Registers > File sources (names, active, order; reason, If-Match, audited as `file_source_update`). Hidden, never deleted. A new source is a new row plus its owner mapping, in a later change.
- `files_of(kind, id)`: security invoker, a UNION over the active sources of that kind. Returns name, type, size, SHA-256, upload time and scan state (via `storage_scan_states`). Never returns the storage key. Live files only (not withdrawn, not rejected). At most the 500 newest files of one record are returned, newest first (LIMIT 500 in `files_of`, also on the scan-state lookup); a record with more shows the newest 500.
- `file_sources` (migration 0923): code, names EN/AR, owner kind (in `entity_kinds`), permission module, active flag, order, version. Seeded with `document_file`, `snag_photo`, `company_document`. Edited in Settings > Registers > File sources (names, active, order; reason, If-Match, audited as `file_source_update`). Hidden, never deleted. A new source is a new row plus its owner mapping, in a later change.
- `files_of(kind, id)`: security invoker, a UNION over the active sources of that kind. Returns name, type, size, SHA-256, upload time and scan state (via `storage_scan_states`). Never returns the storage key. Live files only (not withdrawn, not rejected).
- `GET /file-sources` lists the catalogue. `GET /files?kind&id` reads one record: the owner record must be readable (else 404); files whose module the caller lacks for the owner's region are counted in `hidden`, never described.
- No upload or download path changes. No stored object moves.
- Reset: the catalogue KEEPs.

Not in this change: the entity feature layer (FR-5), a files panel on the record, new sources.

Registers adjusted: none. Reuses: entity_kinds (FR-1), the link-types settings pattern (FR-2), the data reset plan.
