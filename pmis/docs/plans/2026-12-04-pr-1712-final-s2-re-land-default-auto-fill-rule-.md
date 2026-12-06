# Plan note for PR #1712: FINAL-S2 re-land: default auto-fill rule set loaded and ON (of #1263, migration 1761)

Extracted from the diff against `build/final-r2-autoread-seeds-reland`. It adds no scope. Spec note: `specs/pr-1712-final-s2-re-land-default-auto-fill-rule-.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/final-r2-autoread-seeds-reland`).

## Rollback
Revert the PR. The migration 1761_autofill_rule_seeds.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
