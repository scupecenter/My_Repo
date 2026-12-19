# Plan note for PR #1737: LH-9 follow-up re-land on #1720 (R3-24, migration 1720)

Extracted from the diff against `build/lh9-entity-page-reland`. It adds no scope. Spec note: `specs/pr-1737-lh-9-follow-up-re-land-on-1720-r3-24-mig.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/lh9-entity-page-reland`).

## Rollback
Revert the PR. The migration 1720_entity_page_facts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
