# Plan note for PR #1312: Table batch 31: form templates on StandardTable

Extracted from the diff against `feat/table-batch-30`. It adds no scope. Spec note: `specs/pr-1312-table-batch-31-form-templates-on-standar.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-batch-30`).

## Rollback
Revert the PR. No migration is involved.

## Status
Open PR, stacked on #1311 (`feat/table-batch-30`); #1313 stacks on this PR. This note does not merge anything.
