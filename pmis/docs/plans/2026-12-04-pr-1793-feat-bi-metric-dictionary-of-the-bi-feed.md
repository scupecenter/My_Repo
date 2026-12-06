# Plan note for PR #1793: feat(bi): metric dictionary of the BI feed, docs plus read endpoint (m208 i)

Extracted from the diff against `feat/m208-bi-webhook-event`. It adds no scope. Spec note: `specs/pr-1793-feat-bi-metric-dictionary-of-the-bi-feed.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/m208-bi-webhook-event`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
