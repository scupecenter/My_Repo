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
