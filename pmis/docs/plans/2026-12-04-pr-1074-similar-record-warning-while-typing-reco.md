# Plan note for PR #1074: Similar-record warning while typing (records UX 5)

Extracted from the diff against `feat/board-add`. It adds no scope. Spec note: `specs/pr-1074-similar-record-warning-while-typing-reco.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/board-add`).

## Rollback
Revert the PR. The migration 1106_similar_warning.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
