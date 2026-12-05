# Plan note for PR #1083: Dashboard: progress curve reads the Site Daily Reports (B, stacked on #978)

Extracted from the diff against `build/gr-1-site-daily-reports`. It adds no scope. Spec note: `specs/pr-1083-dashboard-progress-curve-reads-the-site-.md`.

## Steps
1. Review the changed code listed in the spec note (13 runtime file(s), 8 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/gr-1-site-daily-reports`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
