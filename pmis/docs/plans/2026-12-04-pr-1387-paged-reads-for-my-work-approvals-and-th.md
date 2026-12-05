# Plan note for PR #1387: Paged reads for My Work, Approvals and the warehouse lists

Extracted from the diff against `feat/cursor-lists-docs-lib-ann`. It adds no scope. Spec note: `specs/pr-1387-paged-reads-for-my-work-approvals-and-th.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/cursor-lists-docs-lib-ann`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
