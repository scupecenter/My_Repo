# Plan note for PR #1955: I2: invoice match rule, refuse approving an over-billed invoice (off by default)

Extracted from the diff against `build/wh-i1-invoice-match`. It adds no scope. Spec note: `specs/pr-1955-i2-invoice-match-rule-refuse-approving-a.md`.

## Steps
1. Review the changed code listed in the spec note (5 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/wh-i1-invoice-match`).

## Rollback
Revert the PR. The migration 3290_invoice_match_rule.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
