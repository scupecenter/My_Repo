# Plan note for PR #1658: Widen comment search to status updates and meetings, and add comments on status updates (WH-29 item B)

Extracted from the diff against `feat/wh29-automation-overview`. It adds no scope. Spec note: `specs/pr-1658-widen-comment-search-to-status-updates-a.md`.

## Steps
1. Review the changed code listed in the spec note (15 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh29-automation-overview`).

## Rollback
Revert the PR. The migration 1606_su_comments.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
