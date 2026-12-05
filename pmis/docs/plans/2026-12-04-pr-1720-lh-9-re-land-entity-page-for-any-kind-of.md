# Plan note for PR #1720: LH-9 re-land: entity page for any kind (of #986)

Extracted from the diff against `feat/fr2-record-links-v2`. It adds no scope. Spec note: `specs/pr-1720-lh-9-re-land-entity-page-for-any-kind-of.md`.

## Steps
1. Review the changed code listed in the spec note (8 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr2-record-links-v2`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
