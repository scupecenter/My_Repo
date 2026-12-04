# Plan note for PR #1481: Labels read their kinds from the catalogue (FR-6 step 1)

Extracted from the diff against `feat/fr6-entity-follows-labels-activity`. It adds no scope. Spec note: `specs/pr-1481-labels-read-their-kinds-from-the-catalog.md`.

## Steps
1. Review the changed code listed in the spec note (6 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr6-entity-follows-labels-activity`).

## Rollback
Revert the PR. The migration 1682_label_kinds_from_catalogue.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
