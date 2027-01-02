# Plan note for PR #1694: Report Center: saved report designs (R3, migration 1670)

Extracted from the diff against `feat/report-calc-v2`. It adds no scope. Spec note: `specs/pr-1694-report-center-saved-report-designs-r3-mi.md`.

## Steps
1. Review the changed code listed in the spec note (12 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/report-calc-v2`).

## Rollback
Revert the PR. The migration 202701021811_report_designs.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
