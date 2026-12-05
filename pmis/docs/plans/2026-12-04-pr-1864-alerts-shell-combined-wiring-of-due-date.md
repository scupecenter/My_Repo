# Plan note for PR #1864: Alerts shell: combined wiring of due-dates, sla, quiet-time and jobs (REN-R5)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1864-alerts-shell-combined-wiring-of-due-date.md`.

## Steps
1. Review the changed code listed in the spec note (20 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 1560_sla_start_alert.sql, 1561_sla_missing_attachment.sql, 1562_sla_clocks_warnings.sql, 1570_due_date_alerts.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
