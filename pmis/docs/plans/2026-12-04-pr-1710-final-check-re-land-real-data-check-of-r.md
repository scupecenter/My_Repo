# Plan note for PR #1710: FINAL-CHECK re-land: real-data check of register links (of #1215)

Extracted from the diff against `build/lh12-link-health-page-reland`. It adds no scope. Spec note: `specs/pr-1710-final-check-re-land-real-data-check-of-r.md`.

## Steps
1. Review the changed code listed in the spec note (2 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/lh12-link-health-page-reland`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
