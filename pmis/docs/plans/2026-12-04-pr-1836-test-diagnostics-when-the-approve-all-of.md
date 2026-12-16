# Plan note for PR #1836: Test: diagnostics when the approve-all of a big New sites batch is short (re-land of #541)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1836-test-diagnostics-when-the-approve-all-of.md`.

## Steps
1. Review the documents listed in the spec note (0 runtime files, 0 test files; diagnostics already on main).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
