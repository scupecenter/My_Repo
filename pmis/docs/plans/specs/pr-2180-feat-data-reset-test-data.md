# PR 2180: Data reset: mark import batches as test data and narrow a reset to them (migration 4037, contract 0.15.4037)

Status: built in this draft PR (branch `feat/data-reset-test-data`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/prisma`: 1 file(s)
- `pmis/apps/api/src`: 2 file(s)
- `pmis/apps/api/test`: 1 file(s)
- `pmis/apps/web/src`: 9 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/4037_data_reset_test_batches.sql`: 1 file(s)

Migrations touched: 2.

## Commits
- test(data-reset): non-null row access under noUncheckedIndexedAccess
- Data reset: mark import batches as test data and narrow a reset to them (migration 4037, contract 0.15.4037)

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
