# Plan note for PR #1761: feat(api): OData v4 read-only layer for the BI feed (m208 step 4)

Extracted from the diff against `feat/pkgA-m208-bi-feed-core`. It adds no scope. Spec note: `specs/pr-1761-feat-api-odata-v4-read-only-layer-for-th.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/pkgA-m208-bi-feed-core`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
