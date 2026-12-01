# Files panel on the record, then one upload and one download path (F4 files, steps 2 to 4)

Status: draft. Step 2 is built in this change. Steps 3 and 4 are described only; each needs the owner questions below answered first.

Problem: stored files sit in three tables (document files, snag photos, company documents). FR-4 (file sources, migration 0923) added one catalogue and one reader, `GET /files?kind&id`, but no screen shows the files of a record in one place, and uploads and downloads still run through three separate paths.

## Step 2 (this change): a read-only Files panel

- Web only. No migration, no new table, no new permission, no contract change. It uses `GET /files` as FR-4 defined it: the owner record must be readable, files whose source module the caller lacks for the owner's region are counted in `hidden` and never described, the storage key is never returned.
- Component `RecordFiles` (section, shown only when there is something to show) and `RecordFilesButton` (a row button that reads nothing until opened, so a list does not fire one call per row). Same pattern as `EntityRelated` and `EntityRelatedButton`.
- Shows name, source label, size, upload time and scan state (`clean`, `pending_rescan`, `infected`, `legacy`). It opens, downloads and replaces nothing: each screen keeps its own download until step 4.
- Placed on every owner kind the catalogue has today, so no kind is left partial: company (Company records page, below Related records), snag (snag card, next to Related), document (document slot row, next to Related). A new source added later to the catalogue appears on its kind's panel with no web change; its row button is added where that kind has a list.
- Labels EN and AR (`recordfiles.*`). Scan states are shown in words, never colour alone.

## Step 3 (not built): one upload function

Today (read from the FR-4 branch): document files are written by `POST /tasks/{id}/slots/{slotId}/files` and `POST /registers/{key}/records/{id}/slots/{slotId}/files` (documents.controller.ts), company documents by `POST /companies/{id}/documents` (company-records.controller.ts). Snag photos by `POST /snags/{id}/photos` (qc/snags.controller.ts, `SnagsService.uploadPhoto`, behind the idempotency-key wrapper of the field PWA, so a replayed queued photo returns the first answer; that wrapper stays outside the routine).

Design:
- One server routine, `storeOwnedFile(source, ownerId, file, actor)`, used by every upload endpoint of every active source. It does what the three paths already share: the upload guard checks, the stored-object envelope, SHA-256, size, scan state, then the owner row of that source's table (columns from the `file_sources` row).
- Endpoint URLs and request shapes stay as they are (no screen change). Each endpoint keeps its own checks that are not about the file (task state, slot rules, company rights) and then calls the routine.
- A new source is one `file_sources` row plus one endpoint that calls the routine; there is no fourth copy of the file handling.
- Tests: one table-driven test that runs the same file through each source and checks the same stored-object fields, the same refusal of a blocked type, and the same audit row.
- Likely needs a column (or table) recording which source wrote a row only if a source cannot be inferred from the owner table. If so it is a draft and goes to the owner first (question 2).

## Step 4 (not built): one download path

Today: `GET /files/{id}/download` (documents.controller.ts), `GET /companies/{id}/documents/{doc_id}/file` (company-records.controller.ts). Snag photos are already served by `GET /files/{id}/download` (documents.service.ts `downloadSnagPhoto`: Documents grant and the Quality module in the snag's region, audited as `document_file_download` with kind `snag_photo`), so only company documents sit on a separate download route. The snag photo rule (both module checks) is the one the shared check must keep.

Design:
- `GET /files/{source}/{id}/download` resolves the file through the catalogue and applies the same module and region check that `files_of` applies, then streams with the existing download headers. The storage key never leaves the server.
- After step 3 has moved the writers, the three old routes are kept as thin aliases for one release (question 3), then removed.
- The Files panel from step 2 gets a download link only after this step (question 4).
- Tests: one table-driven test per source for allowed, wrong region, wrong module, withdrawn file, infected file.

## Owner questions (nothing activated)

1. Step 3: may the three upload endpoints keep their URLs and call one shared routine (no screen change), or should uploads move to a new route?
2. Step 3: does a new column or table to record the writing source need approval before it is built, even as a draft? (A new table, RLS or permission key stays a draft and is not activated.)
3. Step 4: may the old download routes stay as thin aliases for one release, or are they removed with the move?
4. Is a download link inside the Files panel wanted in step 2.1, or only after step 4?

## Rollout

Every owner kind in `file_sources` has the panel from this change. Builder list: Company records page, snag card, document slot row.

## Not in this change

Upload, download, delete, replace, move, versioning, any new source, and any change to who may read a file.


## Step 4 as built (web draft, no table, no migration)

- The Files panel shows one Download button per file (hidden for an infected file, disabled by the same download lock the Archive uses). The path comes from `recordFilePath`: slot files and snag photos use `GET /files/{id}/download`; a company document uses `GET /companies/{party}/documents/{id}/file`.
- The API is unchanged, so the old download routes stay as aliases (Q3) and nothing is removed.
- Not done, needs a decision: serving company documents from `GET /files/{id}/download` as well would need a lookup of a company document by its id alone (the existing function takes party and document). That is a new SQL function plus the contractors-module check, so it is listed as an owner question, not built.

## Step 4b: the server serves company documents on the one route (draft, migration 1702)

- `company_document_file_by_id(uuid)` (db/sql/1702 and the prisma migration, byte-identical): reads a company document by its own id, writes the same `company_document_download` audit row, returns the same four facts, or NULL when the id is not a company document with a stored file. Read function, no table. Owner is pmis_definer, `REVOKE ALL FROM PUBLIC`, EXECUTE to pmis_definer and pmis_app (the convention of 744).
- `GET /files/{id}/download` now tries: slot file, snag photo, company document, blank form. The company step needs the contractors or procurement module (view), the same check as the party route; a caller without it is not told, and the lookup goes on to the blank form.
- `GET /files/{id}/download` still begins with the Documents download grant, so a user with only a contractors grant keeps using the party route. This was left as is on purpose: widening who can download is not part of this change.
- `GET /companies/{id}/documents/{doc_id}/file` is unchanged and stays as the alias for one release (Q3). The panel keeps using it for company documents until the grant question above is decided.
