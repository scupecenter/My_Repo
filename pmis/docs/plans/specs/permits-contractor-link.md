# Spec: Permits & HSE link to the contractor company (1223)

## Why
The register-links sweep left Permits & HSE as the last enabled register with no outgoing link (the other unlinked registers are covered by the open 1080/1081 drafts, are disabled scope rows, or are link targets). The master list asks for the permits registers to link to their contractor (the company the permit was issued to).

## What
One optional text field and one `register_links` row (migration `1223_permits_contractor_link`, mirror `db/sql/1222_permits_contractor_link.sql`):

| register | field | target register | record type | same_site | enforce | labels |
|---|---|---|---|---|---|---|
| permits_hse | contractor_id | contractors | company | false | false | contractor_name, contract_ref |

- The field is optional text in the existing `register_fields` mechanism (0409); no new column type, no endpoint, no code.
- Not same-site: the decision of 2026-11-30 keeps contractor links cross-site, so a permit can name a contractor company recorded on another site.
- Enforce off as everywhere; it is switched on from Settings > Register links after the orphan report is clean.
- The picker, the Related records panel (both sides), the orphan report and the filters come from the existing generic link mechanism.
- The scope rows permits_hse_acq and permits_hse_om hold no records of their own (their records live in permits_hse), so this one declaration covers them.

## What is not here
- No link for gecol (open 1080 draft) or readiness_handover (open 1081 draft) - those PRs carry them.
- No link for site_creation (matrix-only register, no records to link).
- No outgoing link for procurement or contractors: both are link targets of many registers, and procurement's contractor already comes from the typed external party rules; adding more declarations is a separate decision.

## Test
`register-links.test.ts` runs the mirror SQL twice against scratch registers: it expects exactly one link row with the expected attributes (not same-site, enforce off, labels) and exactly one field row.
