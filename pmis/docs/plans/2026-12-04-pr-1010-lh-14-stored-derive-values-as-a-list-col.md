# Plan note for PR #1010: LH-14: stored derive values as a list column, sort, filter, export (migration 1766)

Extracted from the diff against `build/lh14-derive-store-reland`. It adds no scope. Spec note: `specs/pr-1010-lh-14-stored-derive-values-as-a-list-col.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/lh14-derive-store-reland`).

## Rollback
Revert the PR. The migration 1766_derive_list_values.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
