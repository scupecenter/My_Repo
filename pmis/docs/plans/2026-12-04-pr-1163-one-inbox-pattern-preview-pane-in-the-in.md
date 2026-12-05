# Plan note for PR #1163: One inbox pattern: preview pane in the inbox, approvals on the same shell

Extracted from the diff against `feat/my-work-bulk`. It adds no scope. Spec note: `specs/pr-1163-one-inbox-pattern-preview-pane-in-the-in.md`.

## Steps
1. Review the changed code listed in the spec note (15 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/my-work-bulk`).

## Rollback
Revert the PR. The migration 0945_inbox_triage_options.sql, 1048_inbox_pattern.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
