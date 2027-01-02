# Plan note for PR #1635: feat: site cancellation follow-up - 1591 migration (partial Site-ID uniqueness, change-Site-ID door) + SC-1 API

Extracted from the diff against `feat/site-cancel-flow`. It adds no scope. Spec note: `specs/pr-1635-feat-site-cancellation-follow-up-1591-mi.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/site-cancel-flow`).

## Rollback
Revert the PR. The migration 1591_site_code_change.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
