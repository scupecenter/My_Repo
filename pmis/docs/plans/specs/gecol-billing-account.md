# GECOL billing account number (R-3 3a)

## Covered
- Optional `billing_account_no` text field on the GECOL register (Meter and power-on section, shown in the list). Every GECOL invoice references the billing account number; only the meter number was tracked before.

## Excluded
- No new table, no grant, no permission or role change; no deployment.

## Connections checked
- The generic register form and list render the field without web changes; seeded EN/AR labels.

## Docs
- Changelog fragment `2026-12-04-gecol-billing-account.md`; HANDOVER row.

## Registers adjusted
- GECOL: one optional text field.

## Rollout
- Migration 8062 with its byte-identical db/sql mirror, additive and idempotent. Not run locally; CI is the first run.
