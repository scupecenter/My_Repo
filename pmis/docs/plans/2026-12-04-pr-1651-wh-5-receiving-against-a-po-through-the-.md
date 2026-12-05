# Plan note for PR #1651: WH-5: receiving against a PO through the Field offline queue (migration 1596)

Extracted from the diff against `wh5-comments`. It adds no scope. Spec note: `specs/pr-1651-wh-5-receiving-against-a-po-through-the-.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`wh5-comments`).

## Rollback
Revert the PR. The migration 1596_field_receiving_outbox.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
