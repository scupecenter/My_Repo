# PR 2166: Rename the 0629_link_triggers mirror to match the migration directory

Status: built in this draft PR (branch `fix629mirror`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/test`: 1 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/0629_link_triggers.sql`: 1 file(s)

Migrations touched: 1.

## Commits
- Mirror db/sql/0629_link_triggers.sql := the migration, byte-identical
- Restore the merged migration 0629_link_triggers to its merged bytes; keep the mirror identical to it
- test(api): field trips dots test dates counted from today (same fix as #2693)
- Rename the 0629_link_triggers mirror to match the migration directory

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
