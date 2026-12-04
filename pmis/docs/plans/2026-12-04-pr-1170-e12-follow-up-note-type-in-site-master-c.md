# Plan note for PR #1170: E12 follow-up: note type in Site Master columns, task inputs and task panel fields

Extracted from the diff against `feat/e12-note-field`. It adds no scope. Spec note: `specs/pr-1170-e12-follow-up-note-type-in-site-master-c.md`.

## Steps
1. Review the changed code listed in the spec note (18 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/e12-note-field`).

## Rollback
Revert the PR. The migration 1110_site_note_type.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
