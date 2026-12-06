# Plan note for PR #1814: LH-7 stored roll-up values (re-land of #983, migration 1675)

Extracted from the diff against `feat/fr2-record-links-v2`. It adds no scope. Spec note: `specs/pr-1814-lh-7-stored-roll-up-values-re-land-of-98.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr2-record-links-v2`).

## Rollback
Revert the PR. The migration 1675_stored_rollups.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
