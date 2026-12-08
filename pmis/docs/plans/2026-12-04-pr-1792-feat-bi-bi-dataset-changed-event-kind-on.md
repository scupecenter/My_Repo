# Plan note for PR #1792: feat(bi): bi_dataset_changed event kind on the existing outbound engine (m208 h)

Extracted from the diff against `feat/m208-bi-daily-budget`. It adds no scope. Spec note: `specs/pr-1792-feat-bi-bi-dataset-changed-event-kind-on.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m208-bi-daily-budget`).

## Rollback
Revert the PR. The migration 1841_bi_dataset_changed_event.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
