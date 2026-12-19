# Plan note for PR #1654: WH-29 item A: OFF-by-default switch for the Recently removed index (contract 0.15.1603, migration 1603)

Extracted from the diff against `feat/wh29-automation-overview`. It adds no scope. Spec note: `specs/pr-1654-wh-29-item-a-off-by-default-switch-for-t.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/wh29-automation-overview`).

## Rollback
Revert the PR. The migration 1603_recently_removed_switch.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
