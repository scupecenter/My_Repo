# Site Leases and Landlord Relations register (GR-8, migration 1139)

Status: built (migration 1139, mirror `db/sql/1139_site_leases_register.sql`; ops `docs/ops/site-leases.md`).

## Requirement
Lease terms with start, end and renewal dates and status, and the relationship rows: landlord complaints, community objections and access disputes, with a link to the Issue Log for escalation. Used after on-air. Dates and status only: no rent payments (decided not to include them).

## Built
- Register `site_leases`, two approval levels, several records per site, template `TPL-SITE-LEASES`, nav entry, one data-reset part.
- Fields in five sections (Row, Lease, Case, Links, Remark): kind, landlord or party, status, lease start, lease end, renewal date, terms, case date, summary, links to an escalated issue, a stakeholder and a permit, remark.
- Lists in Settings > Dropdown lists: `LeaseRowKind` (lease, landlord complaint, community objection, access dispute) and `LeaseStatus`; the alert days of the renewal date are a Settings list.
- The renewal date feeds the expiry radar (90, 30, 7 days).
- Declared register links (enforce off until the orphan check): Issue Log (same site), Stakeholder Directory (G-9), Permits & HSE (same site). Extends Acquisition and Permits by link.
- Additive only: no existing table, function, grant or permission changes. The Matrix row is empty and no grant is seeded.

## Follow-up named on the row (not in this PR)
Auto-escalate a dispute to the Issue Log.

## Tests
`apps/api/test/site-leases.test.ts` and the register list assertions in `registers.test.ts`. API tests need PostgreSQL.
