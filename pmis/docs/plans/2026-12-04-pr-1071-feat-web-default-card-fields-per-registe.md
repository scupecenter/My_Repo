# Plan note for PR #1071: feat(web): default card fields per register board in Settings (0993)

Extracted from the diff against `feat/board-lanes-card-fields`. It adds no scope. Spec note: `specs/pr-1071-feat-web-default-card-fields-per-registe.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/board-lanes-card-fields`).

## Rollback
Revert the PR. The migration 0993_board_card_fields.sql, 993_board_card_fields.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
