# Plan note for PR #1624: Item 24: link acceptance tests to a contract line (stacked on #967, draft)

Extracted from the diff against `build/g-2-acceptance-tests`. It adds no scope. Spec note: `specs/pr-1624-item-24-link-acceptance-tests-to-a-contr.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/g-2-acceptance-tests`).

## Rollback
Revert the PR. The migration 1585_acceptance_contract_line.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
