# Plan note for PR #1384: feat(web): shared currency formatter for money on screen (LYD, display only)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1384-feat-web-shared-currency-formatter-for-m.md`.

## Steps
1. Review the changed code listed in the spec note (32 runtime file(s), 10 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1417_money_columns_currency.sql, 2779_org_currency.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
