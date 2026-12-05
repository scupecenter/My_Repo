# Plan note for PR #1215: Final check of the register links (FINAL-CHECK)

Extracted from the diff against `feat/lh12-link-health-page`. It adds no scope. Spec note: `specs/pr-1215-final-check-of-the-register-links-final-.md`.

## Steps
1. Review the changed code listed in the spec note (27 runtime file(s), 7 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/lh12-link-health-page`).

## Rollback
Revert the PR. The migration 855_link_health.sql, 1625_link_suggest.sql, 857_link_derive.sql, 1626_save_warnings.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
