# Contractor insurance expiry (R-3 8a)

## Covered
- Optional `insurance_expiry` date field on the Contractors register (Contract section); only the safety certificate expiry was tracked before.
- An expiry-radar entry for the new field, disabled by default like every radar source.

## Excluded
- No new table, no grant, no permission or role change; no deployment.

## Connections checked
- The expiry-radar mechanism (migration 1450 pattern: idempotent entry, enabled false, matrix recipients); the generic register form renders the field without web changes.

## Docs
- Changelog fragment `2026-12-04-contractors-insurance-expiry.md`; HANDOVER row.

## Registers adjusted
- Contractors: one optional date field.

## Rollout
- Migration 4105 with its byte-identical db/sql mirror, additive and idempotent. The radar entry ships disabled. Not run locally; CI is the first run.
