# Plan note for PR #1581: Contract payment and end reminders, group membership end date (R13, R14, WH-15)

Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1581-contract-payment-and-end-reminders-group.md`. Covering spec: `docs/specs/ren-r13-r14-contract-and-end-reminders.md`.

## Steps
1. Review the changed code listed in the spec note.
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration 4731 is above 4730, so the in-place `expiry_radar_notify` patch applies after 3032/3822 and the reminders door after 4730 (`admin_set_expiry_radar`); the number is unique against main and open heads; routes and contract paths match (`PATCH /groups/{id}/members/{userId}`); en and ar keys paired; docs updated in the same PR; the two EXECUTE grants are documented in the migration, the changelog fragment and the contract changelog.
4. Land through the final review only, on base `main`.

## Rollback
Revert the PR. The migration 4731_contract_payment_end_reminders.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Open PR on `main`, not a draft. This note does not merge anything.
