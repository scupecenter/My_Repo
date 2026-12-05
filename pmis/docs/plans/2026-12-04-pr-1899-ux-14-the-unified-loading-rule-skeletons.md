# Plan note for PR #1899: UX-14: the unified loading rule (skeletons at final size, one-time count-up, quiet refreshes, spinners in buttons)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1899-ux-14-the-unified-loading-rule-skeletons.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1940_loading_polish.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
