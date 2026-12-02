# Contacts and leases tied together (R3-C, migration 3720)

Migration 3720 (mirror `db/sql/3720_contacts_leases_links.sql`). Stacked on #1247 (contacts merge, 1095) with #975 (site leases, 1139) merged in. Additive: no table, no grant, no permission, nothing deleted.

Why: `site_contacts` is the one contacts register (1095), but the lease Stakeholder field still pointed at the hidden Stakeholder Directory, a lease had no rent terms, Acquisition kept its own lease dates with no link to the lease register, and the owner contact of Acquisition and Rf_design had no link to the contacts register.

Change:
- `register_links` of `site_leases.stakeholder_id` now targets `site_contacts` (same_site false, labels contact name and role), as 1095 did for Permits and Issue Log.
- `site_leases` gets `rent_amount` (number, LYD like Invoices), `rent_frequency` (list `RentFrequency`: monthly, quarterly, six months, annual, one payment; edited in Settings > Dropdown lists) and `escalation_pct` (percentage). All optional, in the Lease section. No payment is recorded (dates and terms only, as in 1139).
- `acquisition.lease_record_id` links to `site_leases` (same site). The Related records panel shows landlord, status and lease start and end from the linked lease, so the dates are read from the lease and not typed twice. The Acquisition lease dates stay (the expiry radar of 0359 and the feeds of 0061 read them); nothing is copied or removed.
- `acquisition.owner_contact_record_id` and `rf_design.site_owner_contact_record_id` link to `site_contacts` (same site). The 1088 company-contact pickers are kept untouched (they point at the contacts of a company).
- All links are declared with enforce off; Settings > Register links switches them on after the orphan check. The four site_contacts links to acquisition, permit, GECOL and HLC records were already declared by 0551.

Reuses: register_links and the picker (0409), the 1095 re-pointing pattern, the list catalogue mechanism (1139), the 1088 optional link-field pattern. No new mechanism.

Tests: `contacts-leases-links.test.ts`. Needs Postgres.
