# Retention per document type and the due-for-disposal list (WH-18)

Contract 0.15.1515, migration 1515. Builds on the Library (0151, contract 0.15.70): the Archive cards and rows, the guarded settings pattern of `admin_set_library_archive`, and the guarded-key triggers of 0072.

## Scope check against WH-18
- **"Settings table of retention per document type"**: this slice. Settings > Documents > Retention edits the years per document type (empty = kept forever), System Admin or an all-regions delegate of `admin.settings`, with a reason, If-Match and a server audit.
- **"Read-only 'due for disposal' list"**: this slice. Library > Disposal lists the approved documents past their type's retention, most overdue first, and links each row back to the Archive. Nothing on the page writes.
- **"Hide never delete"**: a document past its retention is hidden from the Archive (cards and list, the zip included) and stays on disk and in the database; `include_due` on the rows endpoint shows it again. No approved record is rewritten (the 0180 owner principle) and nothing is deleted.
- **Gate "new table"**: answered with the settings store instead (`settings` key `library.retention`), the repo's standing pattern for administration data. No new table, column, RLS or role; the only grants are EXECUTE on the reader and the door (settings-door rule). A dedicated table can replace the storage later without a contract change.

## The setting (migration 1515)
- `library.retention` {rows: [{doc_type_id, years}]}, EMPTY by default: with no rows, nothing is hidden anywhere.
- Read: `library_retention_json()` (every signed-in user). Write: `admin_set_library_retention(jsonb, text, integer)` - System Admin or an all-regions delegate of `admin.settings` (403 `action_forbidden`), a reason, If-Match (428/412), closed body (`unknown_key`), `rows` required, one row per document type (`duplicate`), each a known document type (`unknown_document`) with a whole number of years 1..100 (`out_of_range`). Audited as `library_retention_update` (before and after).
- The guarded-key triggers of 0072 learn `library.retention`: a direct write to the row is refused.

## The derived lists
- The retention clock runs from the row's `approved_at` (the file's approved date, else the approval step's date, as the Archive computes it); a row with no approval date is never due. Due = `approved_at + years` before today (Africa/Tripoli date, as the Archive dates).
- `GET /library/archive` and `GET /library/archive/rows` (and the zip, which shares the rows filter) exclude due rows; `GET /library/archive/rows?include_due=true` lists them again. Superseded file versions follow the same rule.
- `GET /library/disposal` (the rights of the Archive rows: `sites.documents` view, the caller's regions and register modules) lists the due rows, current and superseded, most overdue first: site, region, document, file, approved date, retention years, due since, days overdue. `q`, `doc_code`, `site_id` and paging as the Archive list. Read-only.

## Web
- Settings > Documents > Retention (System Admin only): the table of every document type (inactive included) with a years field per row; empty means kept forever. Saved with a reason through the guarded dialog; unsaved changes are guarded like the Archive settings.
- Library > Disposal (a Library tab, next to Archive): the read-only list above; a row links to the site and to the Archive list of its document type with `due=true`, which shows the hidden rows with a note.

## Permission model
Two new EXECUTE grants to pmis_app: `library_retention_json()` and `admin_set_library_retention(jsonb,text,integer)` (settings-door rule). The disposal list and the Archive exclusion run inside the existing service queries under the existing `sites.documents` view right; no new permission, no new grant on a table.

## Out of scope
A real disposal workflow (marking disposed, certificates of destruction, a retention hold or legal freeze) and per-region retention. The list is a report; disposal itself stays a business act outside the workspace.
