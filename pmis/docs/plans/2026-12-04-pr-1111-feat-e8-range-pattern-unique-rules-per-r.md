# Plan note for PR #1111: feat: E8 range, pattern, unique rules per register column (0971)

Extracted from the diff against `feat/form-logic-required-default`. It adds no scope. Spec note: `specs/pr-1111-feat-e8-range-pattern-unique-rules-per-r.md`.

## Steps
1. Review the changed code listed in the spec note (15 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/form-logic-required-default`).

## Rollback
Revert the PR. The migration 0971_field_rules.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
