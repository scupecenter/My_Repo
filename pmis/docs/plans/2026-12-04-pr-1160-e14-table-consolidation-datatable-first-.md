# Plan note for PR #1160: E14 table consolidation: JobRuns and Deployments on TableEngine, tracked metric

Rebuilt in carrier #4384 over `main` 50d1afd7f9a6. It adds no scope. Spec note: `specs/pr-1160-e14-table-consolidation-datatable-first-.md`.

## Steps
1. Review the changed code listed in the spec note (1 runtime file, 3 test files, 1 baseline file).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: docs and HANDOVER updated in the same PR; inventory counts corrected to the carrier delta.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. No migration is involved.

## Status
Open carrier #4384. This note does not merge anything.
