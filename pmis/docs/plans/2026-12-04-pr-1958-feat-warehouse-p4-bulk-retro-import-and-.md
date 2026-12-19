# Plan note for PR #1958: feat(warehouse): P4 bulk retro import and variants panel

Extracted from the diff against `feat/wh-p2-packing-pallets`. It adds no scope. Spec note: `specs/pr-1958-feat-warehouse-p4-bulk-retro-import-and-.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh-p2-packing-pallets`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
