# Plan note for PR #1653: REN-1c: Overdue tasks and SLA lists as scheduled exports (draft)

Extracted from the diff against `spec/expiry-export-hook`. It adds no scope. Spec note: `specs/pr-1653-ren-1c-overdue-tasks-and-sla-lists-as-sc.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 2 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`spec/expiry-export-hook`).

## Rollback
Revert the PR. The migration 1604_overdue_sla_export_packs.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
