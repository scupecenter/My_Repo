# Site lease rent terms (R-3 27a)

## Covered
- Optional rent terms on the Site Leases register: `rent_amount` (number, in the list), `rent_frequency` (list_code, new RentFrequency catalogue: Monthly / Quarterly / Semiannual / Yearly, pending like the GR-8 catalogues), `escalation_pct` (number). Standard lease administration tracks these; the register tracked none of them.

## Excluded
- No new data table, no grant, no permission or role change; no deployment.

## Connections checked
- GR-8 list-catalogue pattern (pending catalogues, ON CONFLICT DO NOTHING); the generic register form renders the fields without web changes; stacked on the site_leases branch (migration 1139).

## Docs
- Changelog fragment `2026-12-04-site-leases-rent-terms.md`; HANDOVER row.

## Registers adjusted
- Site Leases: three optional fields in the Lease section; one new list catalogue.

## Rollout
- Migration 4110 with its byte-identical db/sql mirror, additive and idempotent; stacked on the site_leases branch and lands with it. Not run locally; CI is the first run (stacked PRs run no CI; first full run is on merge to main).
