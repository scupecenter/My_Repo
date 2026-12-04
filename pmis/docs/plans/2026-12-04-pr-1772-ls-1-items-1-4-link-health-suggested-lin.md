# Plan note for PR #1772: LS-1 items 1-4: link health, suggested links, auto-fill, save warnings (re-land of #778, migrations 1773-1776)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1772-ls-1-items-1-4-link-health-suggested-lin.md`.

## Steps
1. Review the changed code listed in the spec note (25 runtime file(s), 4 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1773_link_health.sql, 1774_link_suggest.sql, 1775_link_derive.sql, 1776_save_warnings.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
