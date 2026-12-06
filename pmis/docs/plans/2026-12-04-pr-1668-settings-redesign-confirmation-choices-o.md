# Plan note for PR #1668: Settings redesign: confirmation choices on the server, migration 1621 (rebuild of #1362)

Extracted from the diff against `settings-ui/interface-confirmations`. It adds no scope. Spec note: `specs/pr-1668-settings-redesign-confirmation-choices-o.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`settings-ui/interface-confirmations`).

## Rollback
Revert the PR. The migration 1623_confirmation_prefs.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
