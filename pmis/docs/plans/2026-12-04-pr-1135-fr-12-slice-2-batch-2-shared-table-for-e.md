# Plan note for PR #1135: FR-12 slice 2 batch 2: shared table for Export log, Online now, Contractor performance

Extracted from the diff against `feat/fr12-tablekit`. It adds no scope. Spec note: `specs/pr-1135-fr-12-slice-2-batch-2-shared-table-for-e.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr12-tablekit`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
