# U-22 steps 2 and 3: company documents and generated forms on document slots

Migrations 4034 and 4035, contract 0.15.4034 and 0.15.4035. Step 1 spec: `u22-documents-unification.md` (PR of step 1).

## Step 2 (4034): company documents
- `document_slots.party_id` (an external party): the third owner of a slot; the one-owner check allows at most one of task, register record, daily plan row, status update, party. A party slot is global (no site, no region).
- Placement kind `party` with `party_type_code` to `company_document_types.code`; for each company document type a mirror document type `company_<code>` (version 1, one placement, formats, 25 MB, one current file). Compliance rules stay on `company_document_types`.
- Copy: one slot per company document (the slot id is the document id) and one current `document_files` row per stored file, in its own file group. Nothing is deleted; `company_documents` keeps `doc_number`, `issued_on`, `notes`, `rev`.
- Dual write in `company_document_save` (`u22_company_document_slot_sync`): a new file is a new version of the slot file group, the older one superseded.
- Read switch: guarded setting `u22.company_documents` {file_from: row | slots}, default row; `GET/PUT /settings/company-documents-storage` (System Admin or an all-regions delegate of settings edit, reason, If-Match, audit). `company_documents_list` and the download read the slot file when `slots`.
- `doc_slot_owner_for_write` and `doc_slot_audit` learn the party owner (rule of `company_document_save`, audited as company_document).

## Step 3 (4035): generated forms
- The generator stays. The API stores the rendered bytes through the storage door and calls `lib_generated_slot_file`: the slot file id is the `library_generated_docs` id; a new generation supersedes the older generated file and never an uploaded signed one; the slot is the task slot of the form's document type (created when the form reached the task later).
- Void withdraws the slot file (`lib_generated_void`). `lib_generated_read` adds `storage_key`, `mime_type`, `size_bytes`; the download streams the slot file when one exists, otherwise the row.
- No blind copy of old rows: their bytes live only in `library_generated_docs.html`.

## Not in these steps
Snag photos and the media gallery. No grant, role or permission change; new functions are owned by pmis_definer.

## Tests
`apps/api/test/company-documents-u22.test.ts`, `apps/api/test/w5-library.test.ts`.
