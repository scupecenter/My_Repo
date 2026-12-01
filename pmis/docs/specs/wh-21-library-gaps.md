# WH-21 (item 21): Library smaller gaps - spec

Scope: the four approved parts only. Excluded (later, per item): autofill site+uploader company, controlled-copy watermark, per-document check-in/out.

## Findings that change the item text

1. Part 2 (sha256 verify) needs NO new column. `stored_object_meta.plain_sha256` is already computed at store time (storage.service.ts sha256Hex) and `document_files.storage_key` links every file row to its stored object. The item's "new column" gate assumption is wrong; a verify action recomputes the sha256 of the decrypted current bytes and compares. Legacy rows where plain_sha256 IS NULL have no baseline: verify reports `no_baseline` (and a lazy backfill can repair on first read).

2. Part 1 (index generated forms + template HTML in document_texts) cannot be purely additive: document_texts.file_id is the PK referencing document_files and slot_id is NOT NULL with slot-based RLS; generated docs live in library_generated_docs (region-scoped, no slot). Design below extends document_texts instead of a second table, per the item text.

## Part 1 - index generated forms and template HTML in document_texts

- Migration (reserved 1525): ALTER document_texts: file_id DROP NOT NULL, slot_id DROP NOT NULL; ADD generated_id uuid NULL REFERENCES library_generated_docs(id) ON DELETE CASCADE; ADD template_id uuid NULL REFERENCES library_form_templates(id) ON DELETE CASCADE; CHECK exactly one of (file_id, generated_id, template_id) is set; partial unique indexes on generated_id and template_id; DROP+CREATE rls_select to also allow rows whose generated_id is region-visible (app_region_check) and template rows (visible to any signed-in actor, templates are global library items). db/sql and prisma mirrors byte-identical.
- Definer door: document_text_put gains a source kind (file | generated | template); indexing job additionally drains pending library_generated_docs (html IS NOT NULL) and library_form_templates, stripping HTML tags to text_norm. Statuses reuse the existing enum.
- Search results for generated/template rows link to the generated-document preview / template view instead of a file download.

## Part 2 - sha256 verify action

- Endpoint POST /documents/files/:id/verify (permission: same as download of the slot; audited like a download with purpose 'verify').
- Definer function document_file_verify: reads stored bytes through the same door as download, recomputes sha256, compares to stored_object_meta.plain_sha256; returns match | mismatch | no_baseline. Mismatch and no_baseline write audit rows with both hashes. No schema change.

## Part 3 - generated docs in Related records and site 360

- Related records endpoint: generated docs (by task_id / site_id) added to the related-records payload of registers that link tasks/documents.
- Site 360 documents tab: DocumentsPanel gains a generated-documents section fed by a list endpoint over library_generated_docs (region check as lib_generated_read). Read-only, no schema change.

## Part 4 - one column source for documents grid and archive

- Today: Archive.tsx owns COLS + useTablePrefs('library-archive-*') + useArchiveSetting default_columns; the documents grid builds columns from doc codes in grid.service.ts. Two sources confirmed.
- Unify: extract a shared documents-columns module (web) consumed by both; Archive keeps its table-prefs keys (stored prefs stay valid), the grid maps its doc-code columns onto the same definitions.

## Gates / flags for parent

- Part 1 alters document_texts (nullable relaxation + 2 columns + CHECK + policy recreation) - a table change, reported here before migrating. No new grants; RLS stays forced; definer-only writes unchanged.
- WH-21 was shown reassigned to the registers owner in the WH tracker at 18:07; my parent assigned WH-21..24 to me at 18:51 - proceeding under the parent's assignment, overlap flagged.

## Tests

- document_texts: source-kind check constraint, policy visibility for generated rows (region-scoped), indexer drains generated + template rows.
- verify: match / mismatch / no_baseline paths, audit rows.
- related records + site 360 list endpoints: generated docs present, region scoping.
- Archive/grid shared columns: prefs keys unchanged, same render.
