# Plan note for PR #1852: FR-6: label kinds from entity_kinds catalogue (1980)

Extracted from the diff against `build/fr6-column-locks-reland`. It adds no scope. Spec note: `specs/pr-1852-fr-6-label-kinds-from-entity-kinds-catal.md`.

## Steps
1. Review the changed code listed in the spec note (6 runtime file(s), 0 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/fr6-column-locks-reland`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
