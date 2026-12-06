# Plan note for PR #1625: DB-P6 web: staged dashboard fetch with per-card skeletons

Extracted from the diff against `dbp6-lazy-parts`. It adds no scope. Spec note: `specs/pr-1625-db-p6-web-staged-dashboard-fetch-with-pe.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`dbp6-lazy-parts`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
