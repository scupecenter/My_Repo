# Plan note for PR #1754: R3-4: StandardTable paste range and fill down

Extracted from the diff against `feat/table-batch-18`. It adds no scope. Spec note: `specs/pr-1754-r3-4-standardtable-paste-range-and-fill-.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/table-batch-18`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
