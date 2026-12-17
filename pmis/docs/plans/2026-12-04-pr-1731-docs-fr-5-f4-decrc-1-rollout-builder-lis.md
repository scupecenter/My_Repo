# Plan note for PR #1731: docs(FR-5/F4): decRC-1 rollout builder list for file sources

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1731-docs-fr-5-f4-decrc-1-rollout-builder-lis.md`.

## Steps
1. Review the changed code listed in the spec note (0 runtime file(s), 0 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Docs only; prepared on current main in wave 7 (the generated schema.d.ts change of the original branch is already on main and is not carried).
