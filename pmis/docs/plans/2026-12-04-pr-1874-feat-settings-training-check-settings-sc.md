# Plan note for PR #1874: feat(settings): training check settings screen (G-8 a, migration 2001)

Extracted from the diff against `build/g-8-training-records`. It adds no scope. Spec note: `specs/pr-1874-feat-settings-training-check-settings-sc.md`.

## Steps
1. Review the changed code listed in the spec note (55 runtime file(s), 15 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`build/g-8-training-records`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql, 1494_site_compare.sql, 1621_header_aliases.sql, 2001_training_assignment_settings.sql, 2771_file_limits.sql, 2772_job_hours.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
