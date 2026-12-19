# Plan note for PR #1313: Table batch 32: library forms on StandardTable

Extracted from the diff against `feat/table-batch-31`. It adds no scope. Spec note: `specs/pr-1313-table-batch-32-library-forms-on-standard.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime files, 2 test files, migration 12634 and its byte-identical mirror).
2. Run the typecheck and the tests named in the spec note in CI on the exact head.
3. Check connections: docs updated in the same PR; library-form row, action, search, count and empty testids are preserved.
4. Land only in stacked order after `feat/table-batch-31` and after migration ancestors 12631, 12632 and 12633 have merged; never jump a predecessor.

## Rollback
Revert the PR for the code and docs. Migration 12634 is additive only (nullable linkage columns, one index and a table comment on `wiki_pages` when present); removing those database objects would need a separate forward migration.

## Status
Ready PR, stacked on `feat/table-batch-31`. This note does not merge anything.
