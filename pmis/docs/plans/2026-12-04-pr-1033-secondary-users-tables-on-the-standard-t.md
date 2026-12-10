# Plan note for PR #1033: Secondary Users tables on the standard table (V-5 follow-up)

Extracted from the diff against `feat/people-tables`. It adds no scope. Spec note: `specs/pr-1033-secondary-users-tables-on-the-standard-t.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/people-tables`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
