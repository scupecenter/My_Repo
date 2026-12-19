# Plan note for PR #1702: Contractor merge (re-land, stacked on #1692)

Extracted from the diff against `feat/di7-file-inbox-reland`. It adds no scope. Spec note: `specs/pr-1702-contractor-merge-re-land-stacked-on-1692.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/di7-file-inbox-reland`).

## Rollback
Revert the PR. The migration 1642_contractor_merge.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
