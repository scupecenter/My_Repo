# Plan note for PR #1692: DI-7 file inbox (re-land, stacked on #1686)

Extracted from the diff against `feat/di5-merge-gate-reland`. It adds no scope. Spec note: `specs/pr-1692-di-7-file-inbox-re-land-stacked-on-1686.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/di5-merge-gate-reland`).

## Rollback
Revert the PR. The migration 1636_file_inbox.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
