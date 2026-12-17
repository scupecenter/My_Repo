# Plan note for PR #1758: m208 BI feed: PostgreSQL test suites and customer connect guide (steps 6 and 7)

Extracted from the diff against `main` (the BI feed core, migration 1701, is already on main). It adds no scope. Spec note: `specs/pr-1758-m208-bi-feed-postgresql-test-suites-and-.md`.

## Steps
1. Review the changed code listed in the spec note (0 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, on `main`.

## Rollback
Revert the PR. No migration is involved.

## Status
Tests and docs only; prepared on current main in wave 7.
