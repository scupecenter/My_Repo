# Plan note for PR #1689: Report Center: alert me on schedules (R9, migration 1634)

Extracted from the diff against `feat/report-formats-v2`. It adds no scope. Spec note: `specs/pr-1689-report-center-alert-me-on-schedules-r9-m.md`.

## Steps
1. Review the changed code listed in the spec note (9 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/report-formats-v2`).

## Rollback
Revert the PR. The migration 1634_report_alerts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
