# Plan note for PR #1757: Dashboard: curve reads the Site Daily Reports (re-land of #1083 own commits)

Extracted from the diff against `build/gr1-site-daily-reports-reland`. It adds no scope. Spec note: `specs/pr-1757-dashboard-curve-reads-the-site-daily-rep.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/gr1-site-daily-reports-reland`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
