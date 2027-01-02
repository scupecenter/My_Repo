# Plan note for PR #1482: feat(presence): field-level Who is working (PRES-2, 0.15.1381)

Extracted from the diff against `feat/who-working-b3`. It adds no scope. Spec note: `specs/pr-1482-feat-presence-field-level-who-is-working.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/who-working-b3`).

## Rollback
Revert the PR. The migration 202701021608_presence_field.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
