# ENG-2 step 1: withdrawn document files in the recycle bin, read only (migration 1451, contract 0.15.1451)

Owner decision 2026-12-01 16:40 (engine reuse, ENG-2; Ahmed's own message at 16:40:27, relayed by Main). Main's instruction 16:56: build the documents bin UI without the restore door.

## What it does
Settings > Registers > Recycle bin gets a second table, "Withdrawn document files": the files withdrawn from a document slot inside the retention window of the existing bin setting (`recycle_bin.settings`, 30 to 730 days, default 90). Columns: file and version, document type, site, withdrawn date and person, kept until. `GET /recycle-bin/documents` (db function `recycle_bin_documents_json`), System Admin only, newest first, at most 500.

## Rules
- Read only. A withdrawn file is never deleted (`document_files` keeps the row with `withdrawn_at`). No download, no restore here.
- Same gate as the register bin (`app_actor_is_system_admin`). No change to roles, grants or row level security; the only SQL grant is EXECUTE on the new reader for the app role.
- The retention is the existing setting, so one place sets it for both tables.

## Not in this step
The restore door (`admin_restore_document_file`: System Admin, step-up, reason, audit) and sites in the bin (design question A). Both wait for the owner's explicit answer.

## Rollout
Applies to the Recycle bin screen for System Admin. Does not apply to non-admins, to register records (unchanged), or to sites. No option needed: it only lists existing data.
