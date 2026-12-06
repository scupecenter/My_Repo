# Plan note for PR #1216: feat(dashboard): skeleton and lazy load of cards (DB-P6)

Extracted from the diff against `feat/db-p4-views`. It adds no scope. Spec note: `specs/pr-1216-feat-dashboard-skeleton-and-lazy-load-of.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/db-p4-views`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
