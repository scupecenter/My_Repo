# Plan note for PR #1943: ENG-24: one shared notification engine (default OFF)

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1943-eng-24-one-shared-notification-engine-de.md`.

## Steps
1. Review the changed code listed in the spec note (22 runtime file(s), 3 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 3031_eng24_producers_core.sql, 3032_eng24_producers_sched.sql, 3033_eng24_doors_values.sql, 3034_eng24_doors_select.sql, 3035_eng24_doors_ticks.sql, 4919_unified_notifications.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

#1943 merged; migrations 3031-3035 and 4919 mirrors on main; /settings/notifications-module in contract; eng24-notifications.test.ts; docs/spec/4919-unified-notifications.md
