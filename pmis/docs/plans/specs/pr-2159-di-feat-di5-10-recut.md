# PR 2159: feat(di5): dedupe suggestions, read only

Status: built in this draft PR (branch `di/feat/di5-10-recut`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- `pmis/apps/api/prisma`: 6 file(s)
- `pmis/apps/api/src`: 8 file(s)
- `pmis/apps/api/test`: 3 file(s)
- `pmis/apps/web/src`: 23 file(s)
- `pmis/contracts/openapi.yaml`: 1 file(s)
- `pmis/db/sql/3993_dedupe_suggestions.sql`: 1 file(s)
- `pmis/db/sql/3994_merge_gate.sql`: 1 file(s)
- `pmis/db/sql/3996_file_inbox.sql`: 1 file(s)
- `pmis/db/sql/3997_contractor_merge.sql`: 1 file(s)
- `pmis/db/sql/3998_quality_board.sql`: 1 file(s)

Migrations touched: 10.

## Commits
- fix(settings): restore data file-limits/schedules sections, routes and imports lost in a union merge; drop duplicate headerAliases locale blocks (exact copies of main)
- mapping.service: drop the duplicate DI-15 header alias schema and methods (main has them)
- fix: complete the truncated useSetImportsMerge hook
- docs: point the re-cut history lines at the renumbered migrations (3994, 1629)
- feat(import): names from pasted text or an e-mail body (DI-10)
- feat(import): unlink and re-link a written name (DI-9)
- feat(import): written column names for register imports (DI-15)
- feat(data-quality): board covers every register, queue counts (DI-8)
- feat(intake): merge duplicate contractors (0937)
- feat(intake): DI-7 file inbox with rule-based classification (0936)
- feat(di5): who may merge duplicate sites, merge log
- feat(di5): dedupe suggestions, read only

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
