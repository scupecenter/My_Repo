# Plan note for PR #1820: Rebuild: site health card follows the region filter (DB-3)

Extracted from the diff against `feat/site-health-r`. It adds no scope. Spec note: `specs/pr-1820-rebuild-site-health-card-follows-the-reg.md`.

## Steps
1. Review the changed code listed in the spec note (7 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/site-health-r`).

## Rollback
Revert the PR. No migration is involved.

## Status
Draft PR. This note does not merge anything.
