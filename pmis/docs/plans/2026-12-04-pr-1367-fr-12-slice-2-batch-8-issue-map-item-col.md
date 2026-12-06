# Plan note for PR #1367: FR-12 slice 2 batch 8: issue map, item columns and SLA tasks on the shared table

Extracted from the diff against `feat/fr12-tablekit-7`. It adds no scope. Spec note: `specs/pr-1367-fr-12-slice-2-batch-8-issue-map-item-col.md`.

## Steps
1. Review the changed code listed in the spec note (15 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr12-tablekit-7`).

## Rollback
Revert the PR. The migration 1501_status_update_teams_list.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
