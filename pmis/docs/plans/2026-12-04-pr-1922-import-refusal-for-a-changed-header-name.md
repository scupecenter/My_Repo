# Plan note for PR #1922: Import refusal for a changed header names the columns and offers the template download (G3)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1922-import-refusal-for-a-changed-header-name.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
