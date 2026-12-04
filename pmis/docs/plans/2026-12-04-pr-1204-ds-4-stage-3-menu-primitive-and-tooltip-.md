# Plan note for PR #1204: DS-4 stage 3: Menu primitive and Tooltip alias (TemplateExportMenu migrated)

Extracted from the diff against `feat/ds9-12-li5-ds11`. It adds no scope. Spec note: `specs/pr-1204-ds-4-stage-3-menu-primitive-and-tooltip-.md`.

## Steps
1. Review the changed code listed in the spec note (54 runtime file(s), 13 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/ds9-12-li5-ds11`).

## Rollback
Revert the PR. The migration 1020_finance_aging_bands.sql, 1494_site_compare.sql, 1621_header_aliases.sql, 2771_file_limits.sql, 2772_job_hours.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
