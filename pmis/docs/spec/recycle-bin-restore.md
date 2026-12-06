# ENG-2 step 2: restore a withdrawn file, and merged-away sites in the bin (migration 1454, contract 0.15.1454)

Owner decisions 2026-12-01 17:15 (Ahmed's quote-reply "نعم", relayed by Main): the restore door for document files, and question A = option 2 for sites.

## Files
Settings > Registers > Recycle bin, "Withdrawn document files": each row gets a Restore button. `POST /recycle-bin/documents/{id}/restore` (db `admin_restore_document_file`): System Admin, step-up, a reason, audit `document_file_restore`. The file must be withdrawn inside the retention window of the existing setting. It returns as the current version of its slot and the slot status is recomputed exactly like a withdraw does (uploaded when the slot reaches its minimum, else missing). Refused (409) while the slot is under review or approved, while a newer version of the same file is current, or when the slot is at its maximum number of files. The file content never changes.

## Sites
"Sites hidden by a merge": `GET /recycle-bin/sites` (db `recycle_bin_sites_json`, System Admin, read only). Lists duplicates merged inside the same window with a link to the kept site. No restore, because a merge re-points the data of the duplicate (a real merge undo is option 3, not chosen).

## Grants
No table, role, profile or row level security change. Only EXECUTE on the two new functions for the app role (the recycle bin pattern of migration 0250).

## Rollout
Applies to the Recycle bin screen for System Admin, files and merged sites. Does not apply to other roles, register records (unchanged), or the site merge itself. No automatic behaviour, nothing on by default.
