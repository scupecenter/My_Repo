# Plan note for PR #1269: SL-11 batch 4: no table moves at this head (metric stays 128)

Extracted from the diff against `feat/sl11-tables-3`. It adds no scope. Spec note: `specs/pr-1269-sl-11-batch-4-no-table-moves-at-this-hea.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/sl11-tables-3`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
