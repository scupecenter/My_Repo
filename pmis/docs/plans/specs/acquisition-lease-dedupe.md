# Acquisition lease fields hidden in favour of Site Leases (R-3 2a)

## Covered
- The lease lifecycle lives in the Site Leases register (migration 1139, GR-8). The acquisition register stops carrying the same facts twice: `ownership_type`, `lease_expiry_date` and `site_handback_date` are hidden (is_active false, not required, out of the list).

## Excluded
- Nothing is deleted: recorded data stays in the records and the fields can be brought back from Settings. No table drop, no grant, no permission or role change; no deployment.

## Connections checked
- The house hide-don't-delete pattern (precedent: HLC request fields); Site Leases carries lease start/end, renewal, status, terms, legal cases and (4110) rent terms; acquisition keeps its other fields.

## Docs
- Changelog fragment `2026-12-04-acquisition-lease-dedupe.md`; HANDOVER row.

## Registers adjusted
- Acquisition: three lease fields hidden (data kept). Site Leases owns the lease lifecycle.

## Rollout
- Migration 4111 with its byte-identical db/sql mirror; stacked on the site_leases branch and lands with it. Not run locally; CI is the first run (first full run on merge to main).
