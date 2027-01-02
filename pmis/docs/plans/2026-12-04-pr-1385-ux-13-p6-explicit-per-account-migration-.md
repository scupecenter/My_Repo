# Plan note for PR #1385: UX-13 p6: explicit per-account migration choice

Extracted from the diff against `feat/ux13-p5-cleanup`. It adds no scope. Spec note: `specs/pr-1385-ux-13-p6-explicit-per-account-migration-.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 15 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/ux13-p5-cleanup`).

## Rollback
Revert the PR. The migration 1402_user_memory.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
