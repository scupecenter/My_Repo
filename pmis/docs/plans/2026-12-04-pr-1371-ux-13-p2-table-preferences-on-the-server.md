# Plan note for PR #1371: UX-13 p2: table preferences on the server (migration 1401)

Extracted from the diff against `feat/ux13-p1-card-notes`. It adds no scope. Spec note: `specs/pr-1371-ux-13-p2-table-preferences-on-the-server.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/ux13-p1-card-notes`).

## Rollback
Revert the PR. The migration 202701021623_user_table_prefs.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
