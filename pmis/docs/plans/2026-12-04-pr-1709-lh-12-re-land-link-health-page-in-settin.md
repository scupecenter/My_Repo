# Plan note for PR #1709: LH-12 re-land: Link health page in Settings (of #1209)

Extracted from the diff against `feat/l3-link-health`. It adds no scope. Spec note: `specs/pr-1709-lh-12-re-land-link-health-page-in-settin.md`.

## Steps
1. Review the changed code listed in the spec note (3 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/l3-link-health`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
