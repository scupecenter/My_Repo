# Plan note for PR #1733: feat(web): dashboard per-card last updated and number source, Settings switch (DB-5 second part), stacked on #1044

Extracted from the diff against `feat/dash-refresh`. It adds no scope. Spec note: `specs/pr-1733-feat-web-dashboard-per-card-last-updated.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/dash-refresh`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
