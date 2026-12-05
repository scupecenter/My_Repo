# Plan note for PR #1655: WH-5: equipment check-out and check-in through the Field offline queue (migration 1597)

Extracted from the diff against `wh5-receiving`. It adds no scope. Spec note: `specs/pr-1655-wh-5-equipment-check-out-and-check-in-th.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`wh5-receiving`).

## Rollback
Revert the PR. The migration 1597_field_equipment_outbox.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
