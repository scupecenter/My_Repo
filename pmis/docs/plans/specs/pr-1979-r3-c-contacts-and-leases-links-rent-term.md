# R3-C: contacts and leases links, rent terms (3720)

Spec note for PR #1979, extracted from the diff against its base branch (`feat/final-r4-contacts-merge`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-C: contacts and leases links, rent terms (3720)
- Base branch: `feat/final-r4-contacts-merge`
- Size: 43 files changed, 731 insertions(+), 119 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1140_site_contacts.sql, 1142_stakeholder_directory_register.sql, 1143_site_leases_register.sql, 3720_contacts_leases_links.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): site_leases
- ar (1): site_leases

## Tests added
- contacts and leases links (R3-C) (`apps/api/test/contacts-leases-links.test.ts`)
- points the lease Stakeholder at Site Contacts, with the check off (`apps/api/test/contacts-leases-links.test.ts`)
- declares the owner contact links of Acquisition and Rf_design and the lease link of Acquisition (`apps/api/test/contacts-leases-links.test.ts`)
- keeps the site_contacts record links and the 1088 company-contact pickers (`apps/api/test/contacts-leases-links.test.ts`)
- gives a lease rent amount, a rent frequency list and a yearly escalation, all optional (`apps/api/test/contacts-leases-links.test.ts`)
- has the six new fields (`apps/api/test/contacts-leases-links.test.ts`)
- site_leases register (`apps/api/test/site-leases.test.ts`)
- is listed with two levels, its fields and the template (`apps/api/test/site-leases.test.ts`)
- seeds no matrix holder and is a part of the data reset (`apps/api/test/site-leases.test.ts`)
- runs entry to approval (`apps/api/test/site-leases.test.ts`)
- refuses a caller without the module grant (`apps/api/test/site-leases.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1140_site_contacts/migration.sql`
- `apps/api/prisma/migrations/1141_contacts_merge/migration.sql`
- `apps/api/prisma/migrations/1142_stakeholder_directory_register/migration.sql`
- `apps/api/prisma/migrations/1143_site_leases_register/migration.sql`
- `apps/api/prisma/migrations/3720_contacts_leases_links/migration.sql`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/registerForms.ts`
- `apps/web/src/lib/siteDataScreens.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/registersData.ts`
- `contracts/openapi.yaml`
- `db/sql/1140_site_contacts.sql`
- `db/sql/1141_contacts_merge.sql`
- `db/sql/1142_stakeholder_directory_register.sql`
- `db/sql/1143_site_leases_register.sql`
- `db/sql/3720_contacts_leases_links.sql`
Tests:
- `apps/api/test/contacts-leases-links.test.ts`
- `apps/api/test/contacts-merge.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/site-contacts.test.ts`
- `apps/api/test/site-leases.test.ts`
- `apps/api/test/stakeholder-directory.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-site_leases_register.md`
- `docs/changelog-fragments/2026-11-29-stakeholder_directory_register.md`
- `docs/changelog-fragments/2026-12-02-contacts-leases-links.md`
- `docs/ops/site-leases.md`
- `docs/ops/stakeholder-directory.md`
- `docs/reference/relations-map.md`
