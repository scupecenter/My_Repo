# Legal hold on a document file or a site (item 19)

Owner-approved 2026-12-01 (the consolidated proposals, item 19). Migration 1370, mirror `db/sql/1370_legal_hold.sql`. Off by default: nothing is held until a System Admin places a hold.

## What it does
A hold freezes the removal of stored documents while a dispute, audit or investigation is open. It is placed on one **file** (all versions of its file group) or on a whole **site** (every file in the slots of that site), always with a written reason.

## Enforced (in the database, so no path skips it)
- **Void / withdraw:** a held file cannot be withdrawn (`DELETE /tasks/{id}/slots/{slot}/files/{file}`, the register and photo equivalents, and any other path that sets `withdrawn_at`).
- **Move:** a held file cannot be moved to another slot, and no file can be moved into a slot of a held site.
- **Library documents:** a generated Library document of a held site cannot be voided.
- **Answer:** 409 `legal_hold` with `hold_id`. The message says the file or site is under a legal hold. The reason text is shown only to the System Admin.
- **Delete:** stored files are never deleted (existing rule, trigger `document_files_guard`); the project data reset is a separate whole-project action and is not blocked by holds (a hold has no foreign key to a file or site, and `legal_holds` is KEEP in the reset plan).
- **Still allowed:** uploading a new version (the original stays on record), downloads, approvals, and reading.

## Who and how
- Place, release and list: System Admin, or an all-regions delegate of `document_types` edit (the same door as the Document Library settings). **No new permission and no change to the permission grid.**
- `POST /legal-holds` `{ scope: file|site, target_id, reason }`; `POST /legal-holds/{id}/release` `{ reason }`; `GET /legal-holds?status=active|released|all`.
- A hold is never deleted: release records who, when and why. One active hold per file and per site.
- Audited: `legal_hold_place` and `legal_hold_release`, with before and after, the reason, the site and the region.

## Step-up and the Archive row
Place and release also require a fresh step-up (`StepUpService.require`), like the other admin routes (401 `step_up_required`). In the Archive, an admin-only lock button on each row opens a dialog to place a hold on the file or the site, or release the existing one (hover hint, EN/AR). No new setting: holds exist only once an admin places one.

## Data reset
A real reset (not the dry run) is refused while any active hold exists (`object_in_use`, message names Settings > Documents > Legal holds). Owner decision 2026-12-01 (option: block). `data_reset_core` is patched in place by migration 1370; the check sits before the single-reset lock.

## Data
`legal_holds`: scope, file_id, site_id, region_id, reason, placed_by/at, released_by/at, release_reason. RLS enabled and forced, region read policy, no grant to the app role, written only by the definer doors (EXECUTE for the three doors only, to the app role).

## Settings screen
Settings > Documents > Legal holds: the list of active (and released) holds with the reason, who and when, a "Place a hold" form (a site by Site ID, or a file by its file id from the Archive row), and Release with a reason. English and Arabic, with hover hints.

## Places left out
- The project data reset is not blocked by a hold.
- No hold on a document type, a register record or a task; no automatic hold from a rule.
- Step-up on place and release is not added (the doors are admin-only and audited); to be decided by the owner.

## Tests
`apps/api/test/legal-hold.test.ts` (file hold blocks the withdrawal and release lifts it; site hold; permissions and validation; audit rows).

# Item 20: document classification (spec only, not built)

Not built until the owner approves the grant mapping (it changes who can open documents). Proposal for that decision:

- A level on the document type: `public`, `internal` (default, today's behaviour) or `restricted`, set in Settings > Documents > Document types with a reason, audited, versioned with the type.
- `public` and `internal` change nothing. A `restricted` type's files can be downloaded only by a person who also holds an existing view grant of the Document Library (`document_types` view) or who uploaded the file, plus the System Admin. No new permission.
- Every download of a `restricted` file is audited with the level (`document_file_download` already exists; the level is added to its `after` payload), and listed in the audit log filter "restricted downloads".
- Question for the owner: may L2 approvers and Site Engineers of the task keep downloading restricted files of their own tasks (proposed: yes, as the uploader or task holder), or only the Library readers?

## Item 20: exact grant list (what the build would need, nothing else)
Everything below is the complete list. Anything outside it is asked first.

**Tables and columns**
- No new table. The level lives in the existing `document_type_versions.spec` / `document_type_drafts.spec` jsonb (key `classification`, default `internal` when absent), so it is versioned and published with the type. No new column, so no new RLS policy and no new table grant. `pmis_definer` already has SELECT/INSERT/UPDATE on both.
- No grant of any kind to `pmis_app` on a table.

**Functions (all SECURITY DEFINER, `SET search_path = pg_catalog, public`)**
- `doc_classification_of_file(file uuid) RETURNS text`: reads the live level of the file's slot type. EXECUTE to `pmis_app` is NOT needed if only called from the download definer function; if the API must call it directly it is a read-only helper (this would be the one "any other grant" to approve first).
- `doc_restricted_download_ok(file uuid) RETURNS boolean`: true for the System Admin, a holder of the existing `document_types` view grant, the uploader, or (only if the owner says yes) the task holder, L2 approver or Site Engineer of the task. Same call-from-definer note as above.
- Change to the existing `doc_audit`: add no new action; the level is added to the `after` payload of `document_file_download`. The audit-log filter "restricted downloads" is a read filter on that payload, no grant.
- Settings door for the level: reuse the existing document type publish function (`calc_require_admin('document_types', true)`); no new function and no new EXECUTE.

**Permissions grid**
- No new permission. The existing `download_documents` and `document_types` view grants are reused. Nothing added to the grid, so nothing to default off.

**Enforcement points (all must use the same check, reuse not copy)**
- Single file download, the zip job (a restricted file is left out of the zip with a listed "not allowed" line), and blank-form download is unaffected (forms carry no data).
- Archive and Library lists still show restricted rows (name, status); only the file bytes are gated.

**What needs Ahmed's yes before any of this is built**
1. The mapping above changes who can open files (a restricted type closes downloads to people who can today).
2. Whether task holders / L2 approvers / Site Engineers keep access (recommendation: yes).
3. Whether the two helper functions may be EXECUTE-granted to `pmis_app`; recommended default is no, call them only from definer functions.
