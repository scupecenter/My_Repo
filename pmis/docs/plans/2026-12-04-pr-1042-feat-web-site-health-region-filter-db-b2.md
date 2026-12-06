# Plan note for PR #1042: feat(web): site health region filter (DB-B2) + health score chip on the Site page (R2-15)

Extracted from the diff against `feat/dash-site-health`. It adds no scope. Spec note: `specs/pr-1042-feat-web-site-health-region-filter-db-b2.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/dash-site-health`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
