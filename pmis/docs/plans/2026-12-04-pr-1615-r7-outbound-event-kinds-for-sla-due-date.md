# Plan note for PR #1615: R7 outbound event kinds for SLA, due date and expiry (draft)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1615-r7-outbound-event-kinds-for-sla-due-date.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1575_outbound_more_kinds.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
