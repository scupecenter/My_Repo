# Library retention, generated-form search, stored checksum (items 18 and 21)

Source: the consolidated proposals list of 2026-12-01, items 18 and 21 (first four parts), approved for build.
Migrations: 1385 (settings and columns), 1386 (read functions and their EXECUTE grants). Contract 0.15.1385.

## Built
1. Retention (18). `library_retention(doc_type_id, retain_months, basis, version)`. `basis` is `uploaded` or `approved`. Written only by `admin_save_library_retention` (admin path of `document_types`, reason, If-Match, audit `library_retention_update`). Null months switches the rule off and keeps the row. Settings > Documents > Archive, block Retention. Off by default: no rule, nothing due.
2. Disposal list (18). `GET /library/disposal-due`: files of a type with a rule whose time is over, oldest first, caller's own region scope, admin path. Read only: it does not withdraw, hide or delete.
3. Generated-form search (21). `text_norm` is filled from the stored HTML (tags, scripts and styles removed, normalised like `document_texts`). The global search group `documents` adds generated forms by number or text through `library_generated_search`; the text never leaves the function.
4. Stored checksum (21). `GET /library/files/{file_id}/sha256` returns `document_files.sha256`, the value stored at upload. No new column was needed.

## Checked, no change
- One column source for the documents grid and the Archive: the Archive list takes its columns from `library_archive_columns()` and the grid from `document_grid_views`; they read the same files and slots but are separate screens with separate saved views. Merging them is a design change, not a defect. Not built.
- Generated forms on the site page: the site Documents tab already lists each generated form with its number and status (SiteLifecycle). The Related records panel is register-record based; a generated form belongs to a task, not a register record, so it has no entry there. Not built.

## Not built, held or elsewhere
- Legal hold (19) and classification (20): another agent. `library_disposal_due_json` excludes a file under a legal hold through `doc_legal_hold_on_file(file, slot)` (migration 1370).
- Re-hashing the stored bytes to verify a file: needs the storage service in the request path.
- Restricted classes through view grants: a new grant, spec only.
