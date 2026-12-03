# Incident contractor link and authority-reportable (R-3 14a/14b)

## Covered
- An incident names the responsible contractor through a declared link to the Contractors register (`contractor_record_id`, optional; enforce off like every declared link until the operational switch-on).
- Authority-reportable flag (`reportable`, yes_no) and the authority notification date (`authority_notified_date`), both optional, following standard HSE recordable/reportable practice.

## Excluded
- No new table, no grant, no permission or role change; no workflow change; no deployment.

## Connections checked
- The declared-link mechanism (register_links, label fields contractor_name + contract_ref); the generic register form renders the new fields without web changes; i18n comes from the seeded EN/AR labels.

## Docs
- Changelog fragment `2026-12-04-incidents-contractor-reportable.md`; HANDOVER row.

## Registers adjusted
- Incidents: three optional fields (Incident section: reportable, authority_notified_date; new Links section: contractor_record_id) and one declared link, enforce off.

## Rollout
- Migration 4103 with its byte-identical db/sql mirror, additive and idempotent. Fields are optional; nothing changes for existing records. Not run locally; CI is the first run.
