# FINAL-R4: merge duplicate contacts registers into site_contacts (1095)

Spec note for PR #1247, extracted from the diff against its base branch (`build/g-9-stakeholder-directory`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-R4: merge duplicate contacts registers into site_contacts (1095)
- Base branch: `build/g-9-stakeholder-directory`
- Size: 31 files changed, 555 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1095_contacts_merge.sql, 551_site_contacts.sql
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
- en (2): site_contacts, contact_section
- ar (2): site_contacts, contact_section

## Tests added
- contacts merge (FINAL-R4) (`apps/api/test/contacts-merge.test.ts`)
- hides the stakeholder directory, keeps its rows, and points the permit and issue Stakeholder fields at Site Contacts (`apps/api/test/contacts-merge.test.ts`)
- site contacts register (`apps/api/test/site-contacts.test.ts`)
- is listed with two levels, its role list, the template and the links declaration (`apps/api/test/site-contacts.test.ts`)
- seeds no matrix holder (assignment stays with the matrix) (`apps/api/test/site-contacts.test.ts`)
- fills the organization from the company, stores the e-mail in lower case, and refuses bad values on entry (`apps/api/test/site-contacts.test.ts`)
- refuses a caller without the site_contacts module grant (`apps/api/test/site-contacts.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0551_site_contacts/migration.sql`
- `apps/api/prisma/migrations/1095_contacts_merge/migration.sql`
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
- `db/sql/1095_contacts_merge.sql`
- `db/sql/551_site_contacts.sql`
Tests:
- `apps/api/test/contacts-merge.test.ts`
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/matrix.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/api/test/site-contacts.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1247.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/reference/relations-map.md`
