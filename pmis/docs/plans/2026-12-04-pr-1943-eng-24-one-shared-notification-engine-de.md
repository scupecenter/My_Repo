# Plan note for PR #1943: ENG-24: one shared notification engine (default OFF)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1943-eng-24-one-shared-notification-engine-de.md`.

## Steps
1. Review the changed code listed in the spec note (22 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 202701021726_eng24_producers_core.sql, 202701021727_eng24_producers_sched.sql, 202701021728_eng24_doors_values.sql, 202701021729_eng24_doors_select.sql, 202701021730_eng24_doors_ticks.sql, 202701021734_unified_notifications.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
