# Plan note for PR #1293: SL-11 batch 15: no table moves - DataTable gains before, rowActivate and function rowClass (metric stays 98)

Extracted from the diff against `feat/sl11-tables-14`. It adds no scope. Spec note: `specs/pr-1293-sl-11-batch-15-no-table-moves-datatable-.md`.

## Steps
1. Review the changed code listed in the spec note (31 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/sl11-tables-14`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
