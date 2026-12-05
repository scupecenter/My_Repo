# Plan note for PR #1124: dashboard: hide card links when the data is unavailable (DB-N part 3)

Extracted from the diff against `feat/issues-card-no-access`. It adds no scope. Spec note: `specs/pr-1124-dashboard-hide-card-links-when-the-data-.md`.

## Steps
1. Review the changed code listed in the spec note (65 runtime file(s), 17 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/issues-card-no-access`).

## Rollback
Revert the PR. The migration 0980_dash_issue_causes.sql, 1020_finance_aging_bands.sql, 1494_site_compare.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
