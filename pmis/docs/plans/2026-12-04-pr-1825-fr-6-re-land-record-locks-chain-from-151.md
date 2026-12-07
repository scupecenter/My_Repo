# Plan note for PR #1825: FR-6 re-land: record locks chain (from #1511)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1825-fr-6-re-land-record-locks-chain-from-151.md`.

## Steps
1. Review the changed code listed in the spec note (56 runtime file(s), 18 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 0921_entity_kinds.sql, 0922_record_links.sql, 0923_file_sources.sql, 0924_entity_features.sql, 1116_record_locks.sql, 1117_record_column_locks.sql, 1980_label_kinds_from_catalogue.sql, 921_entity_kinds.sql, 922_record_links.sql, 923_file_sources.sql, 924_entity_features.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
