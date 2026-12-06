# Plan note for PR #1320: Table batch 39: workflow migration preview and log on StandardTable

Extracted from the diff against `feat/table-batch-38`. It adds no scope. Spec note: `specs/pr-1320-table-batch-39-workflow-migration-previe.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-batch-38`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
