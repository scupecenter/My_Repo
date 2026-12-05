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

## Addendum (migration 5090): export link life

How long a finished zip export stays available is the Ops limit `export.download_days` (Settings > Security > Limits, 1 to 30, default 7), the one place for this number; `files.limits` has no export number. `doc_job_update` reads it instead of the fixed 7 days, so the default changes nothing. Register import rows and media export size already have settings (`register_import.max_rows`, `media_export_max_items`) and are not repeated. No table, key or permission.

## Addendum (migration 5091): import chunk failures

`import_max_chunk_failures` (1 to 10, default 3) is the sixth number in `files.limits`. A template import run is abandoned after that many failed chunks in a row; the import runner reads it through `fileLimit()` instead of the fixed 3, so the default changes nothing. With this, every number of review item 6 has a setting: company file size and media export size (this card), register import rows (Security > Limits `register_import.max_rows`), chunk failures (this card). The 200 MB upload ceiling stays in code as a hard limit.
