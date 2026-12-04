# PR 2820: DAY1-8: upload policy for rows that match an existing record (skip/update/create), per register and per upload

Status: built in this draft PR (branch `feat/day1-8-import-existing-policy`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/prisma`: 2 file(s)
- `pmis/apps/api/src`: 5 file(s)
- `pmis/apps/api/test`: 1 file(s)
- `pmis/apps/web/src`: 14 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/4231_import_existing_policy.sql`: 1 file(s)
- `pmis/db/sql/4232_import_existing_upload_mode.sql`: 1 file(s)

Migrations touched: 4.

## Commits
- DAY1-8: per-upload choice for rows that match an existing record (upload form, sync + background), falls back to register mode then default
- DAY1-8 follow-up: fix upload 500 (reattach @Injectable above ImportService) and surface counts.skipped in the batch DTO
- DAY1-8: upload policy for rows that match an existing record (skip/update/create), per register and per upload row

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
