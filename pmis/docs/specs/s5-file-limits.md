# Settings review item 5: files and exports limits

Status: built in this PR (migration 2771, contract 0.15.2771).

## What it does
Settings > Data > Files and exports limits (admin only) edits four numbers that were fixed in the code. Each default is the former value, so nothing changes until a value is saved.

| Key | Default | Range | Used by |
| --- | --- | --- | --- |
| company_file_max_mb | 25 | 1-200 | company document upload |
| media_export_max_items | 1000 | 10-5000 | media export selection |
| presence_minutes | 5 | 1-60 | online status in the session log |
| finance_scan_max_rows | 200 | 50-5000 | 3-way match and duplicate invoice lists |

The page also lists the import limits read from the server environment (PMIS_IMPORT_MAX_BYTES, PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES, PMIS_IMPORT_MAX_ROWS), read-only.

## Data
Setting `files.limits` in the existing `settings` table. Functions `file_limits_json()` and `admin_save_file_limits(jsonb,text,integer)`: owner pmis_definer, EXECUTE to pmis_definer and pmis_app. admin.settings edit, reason, If-Match, audit `file_limits_update`. No table, no permission key, no role.

## Not done on purpose
Security limits (sessions, login, rates, import rows) stay in Settings > Security > Limits (`ops.limits`). Hard ceilings stay in code (200 MB, 5000 items).

## Update 2026-12-03 (SET-DEEP-12A, migration 2773)
Fifth key `export_link_days` (1-30, default 7): how many days a finished zip export can be downloaded. See `docs/specs/set-deep-12a-export-link-days.md`.
