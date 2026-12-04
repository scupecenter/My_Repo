# Plan note for PR #1520: FR-12 slice 2: batches 18-35, raw tables to the shared StandardTable (front end only)

Extracted from the diff against `feat/fr12-tablekit-17`. It adds no scope. Spec note: `specs/pr-1520-fr-12-slice-2-batches-18-35-raw-tables-t.md`.

## Steps
1. Review the changed code listed in the spec note (92 runtime file(s), 38 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr12-tablekit-17`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
