# Plan note for PR #1688: Report Center: Excel, Word and picture formats (R7)

Extracted from the diff against `feat/report-drilldown-v2`. It adds no scope. Spec note: `specs/pr-1688-report-center-excel-word-and-picture-for.md`.

## Steps
1. Review the changed code listed in the spec note (35 runtime file(s), 13 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/report-drilldown-v2`).

## Rollback
Revert the PR. The migration 202701021753_report_deliveries.sql, 202701021754_report_schedules.sql, 202701021755_report_settings.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
