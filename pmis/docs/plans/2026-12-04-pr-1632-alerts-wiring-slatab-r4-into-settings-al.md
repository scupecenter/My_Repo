# Plan note for PR #1632: Alerts wiring: SlaTab (R4) into Settings > Alerts

Extracted from the diff against `feat/sla-block`. It adds no scope. Spec note: `specs/pr-1632-alerts-wiring-slatab-r4-into-settings-al.md`.

## Steps
1. Review the changed code listed in the spec note (11 runtime file(s), 5 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/sla-block`).

## Rollback
Revert the PR. The migration 2796_sla_start_alert.sql, 2797_sla_missing_attachment.sql, 2798_sla_clocks_warnings.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
