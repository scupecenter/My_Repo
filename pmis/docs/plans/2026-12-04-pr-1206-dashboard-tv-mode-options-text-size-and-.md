# Plan note for PR #1206: dashboard: TV mode options, text size and tab rotation off by default (DB-P3)

Extracted from the diff against `feat/db-p2-bignum`. It adds no scope. Spec note: `specs/pr-1206-dashboard-tv-mode-options-text-size-and-.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/db-p2-bignum`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
