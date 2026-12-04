# Plan note for PR #1802: R3-9F/R3-9R: copy to another site per task type and instance number (re-land of #1175)

Extracted from the diff against `build/r3-9-copy-deps`. It adds no scope. Spec note: `specs/pr-1802-r3-9f-r3-9r-copy-to-another-site-per-tas.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/r3-9-copy-deps`).

## Rollback
Revert the PR. The migration 1779_repeatable_tasks.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
