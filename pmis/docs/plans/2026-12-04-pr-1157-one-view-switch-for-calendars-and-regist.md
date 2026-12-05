# Plan note for PR #1157: One view switch for calendars and register tabs, tasks board on the shared board

Extracted from the diff against `feat/calendar-resize`. It adds no scope. Spec note: `specs/pr-1157-one-view-switch-for-calendars-and-regist.md`.

## Steps
1. Review the changed code listed in the spec note (14 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/calendar-resize`).

## Rollback
Revert the PR. The migration 1047_view_switch.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
