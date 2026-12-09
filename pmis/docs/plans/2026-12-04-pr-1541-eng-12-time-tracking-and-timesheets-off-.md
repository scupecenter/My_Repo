# Plan note for PR #1541: ENG-12: time tracking and timesheets (off by default)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1541-eng-12-time-tracking-and-timesheets-off-.md`.

## Steps
1. Review the changed code listed in the spec note (27 runtime file(s), 6 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; routes and contract paths match; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1452_time_tracking.sql, app_grants.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.

## Done (verified 2026-12-09)

- Time tracking and timesheets landed (migration 1452 and mirror): db/sql/1452_time_tracking.sql, migration 1452
- Off by default (ui.features section time_tracking; doors refuse while off): 1452 header
- Data-reset and grants entries: docs/ops/data-reset.md, db/sql/app_grants.sql
