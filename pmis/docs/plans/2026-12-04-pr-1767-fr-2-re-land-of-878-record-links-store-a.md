# Plan note for PR #1767: FR-2 (re-land of #878): record links store and link types (migration 0922)

Extracted from the diff against `feat/fr1-entity-kinds`. It adds no scope. Spec note: `specs/pr-1767-fr-2-re-land-of-878-record-links-store-a.md`.

## Steps
1. Review the changed code listed in the spec note (24 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr1-entity-kinds`).

## Rollback
Revert the PR. The migration 0922_record_links.sql, 2771_file_limits.sql, 2772_job_hours.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
