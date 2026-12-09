# Plan note for PR #1758: m208 BI feed: PostgreSQL test suites and customer connect guide (steps 6 and 7)

Extracted from the diff against `feat/pkgA-m208-bi-feed-core`. It adds no scope. Spec note: `specs/pr-1758-m208-bi-feed-postgresql-test-suites-and-.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/pkgA-m208-bi-feed-core`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
