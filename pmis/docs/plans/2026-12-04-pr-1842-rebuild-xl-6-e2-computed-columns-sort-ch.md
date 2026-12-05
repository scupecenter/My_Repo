# Plan note for PR #1842: Rebuild: XL-6 e2 computed columns sort, checklist, totals

Extracted from the diff against `feat/grid-excel-c3-r`. It adds no scope. Spec note: `specs/pr-1842-rebuild-xl-6-e2-computed-columns-sort-ch.md`.

## Steps
1. Review the changed code listed in the spec note (6 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/grid-excel-c3-r`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
