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

# Item 20: document classification (built, migration 1371)

Owner decisions (relayed 2026-12-01): the mapping below, and that L2 approvers and Site Engineers of a task keep downloading restricted files of their own tasks; no new table and no new grant.

- A level on the document type: `public`, `internal` (default, today's behaviour) or `restricted`, a column `document_types.classification` that travels in the type spec (`doc_live_spec`, `doc_validate_spec`, `doc_apply_spec` patched in place), so it is drafted, versioned and published with the type and set in Settings > Documents > Document types (select with hover hint, EN/AR) through the existing save and publish doors with a reason.
- `public` and `internal` change nothing. A `restricted` file downloads only for: the System Admin; its uploader; a holder of the `document_types` view grant in the region of the file; a holder of the task of the file at any level (Data Entry, review, final approval, or whoever acted). Otherwise 403 `restricted_document`.
- The check is inside `doc_audit` (patched in place; every file download already calls it before the first byte) through the helper `doc_restricted_gate`, owned by `pmis_definer`, executable by `pmis_definer` only. Every download audit row carries `after.classification`; the restricted ones are the rows with `classification = restricted`.
- The zip job leaves restricted files out unless the requester is the System Admin, the uploader or a `document_types` viewer in the region. Task holders open restricted files one by one (limit: a task holder's zip omits them, because the zip query runs as the app role and a holder check there would need an extra EXECUTE grant, which was not approved).
- Slots that belong to a register record (no task) have no task holders: uploader, viewers and admin only.
- Lists and the Archive still show restricted rows (name, status); only the bytes are gated.

## Item 20: exact grant list
- Tables/columns: one column on an existing table (`document_types.classification`, default `internal`, CHECK of the three values). No new table, no new RLS policy; `pmis_definer` already writes `document_types`, `pmis_app` stays read-only.
- Functions: new `doc_restricted_gate(text,text,text,jsonb)` (SECURITY DEFINER, owner `pmis_definer`, EXECUTE only to `pmis_definer`, revoked from PUBLIC). Patched in place: `doc_live_spec`, `doc_validate_spec`, `doc_apply_spec`, `doc_audit` (their existing grants are unchanged). No EXECUTE to `pmis_app`.
- Permissions grid: nothing new (reuses `document_types` view and the task holders).
