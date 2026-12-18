# Plan note for PR #1732: FINAL-C5: offline register entry in Field mode (re-land of #1120)

Extracted from the diff against `spec/field-forms-reland`. It adds no scope. Spec note: `specs/pr-1732-final-c5-offline-register-entry-in-field.md`.

## Steps
1. Review the changed code listed in the spec note (14 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`spec/field-forms-reland`).

## Rollback
Revert the PR. The migration 1767_field_registers.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
