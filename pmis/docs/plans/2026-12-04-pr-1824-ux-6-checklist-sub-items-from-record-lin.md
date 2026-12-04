# Plan note for PR #1824: UX-6 checklist sub-items from record links (re-land of #1118, migration 1678)

Extracted from the diff against `feat/fr2-record-links-v2`. It adds no scope. Spec note: `specs/pr-1824-ux-6-checklist-sub-items-from-record-lin.md`.

## Steps
1. Review the changed code listed in the spec note (41 runtime file(s), 8 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/fr2-record-links-v2`).

## Rollback
Revert the PR. The migration 1678_record_checklists.sql, 1679_checklist_sub_items.sql, 1680_file_sources.sql, 2771_file_limits.sql, 2772_job_hours.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
