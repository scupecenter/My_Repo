# Plan note for PR #1644: feat(library): retention rule, disposal list, generated-form search, stored checksum (items 18, 21)

Extracted from the diff against `feat/legal-hold`. It adds no scope. Spec note: `specs/pr-1644-feat-library-retention-rule-disposal-lis.md`.

## Steps
1. Review the changed code listed in the spec note (16 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/legal-hold`).

## Rollback
Revert the PR. The migration 1385_library_retention_text.sql, 1386_library_read_functions.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
