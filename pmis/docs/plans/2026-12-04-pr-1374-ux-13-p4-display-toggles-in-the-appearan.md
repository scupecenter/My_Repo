# Plan note for PR #1374: UX-13 p4: display toggles in the appearance frame (migration 1403)

Extracted from the diff against `feat/ux13-p3-record-memory`. It adds no scope. Spec note: `specs/pr-1374-ux-13-p4-display-toggles-in-the-appearan.md`.

## Steps
1. Review the changed code listed in the spec note (17 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/ux13-p3-record-memory`).

## Rollback
Revert the PR. The migration 1403_ui_prefs_toggles.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
