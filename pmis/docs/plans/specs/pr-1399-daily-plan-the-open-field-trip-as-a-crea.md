# Daily plan: the open field trip as a Create-plan source, and the remaining request kinds on the plan row (1078)

Spec note for PR #1399, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Daily plan: the open field trip as a Create-plan source, and the remaining request kinds on the plan row (1078)
- Base branch: `main`
- Size: 15 files changed, 245 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1078_plan_open_trip.sql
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
- en (4): site_requests, open_access, open_visit, why_open_trip
- ar (4): site_requests, open_access, open_visit, why_open_trip

## Tests added
- a completed site with an open field trip is listed with why open_trip, and leaves when the trip finishes (1078) (`apps/api/test/daily-plan-create.test.ts`)
- opens an access-permit or exploratory-visit draft of the Site Requests register, prefilled with the site and the kind (1078) (`apps/web/src/components/fieldTrip.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1078_plan_open_trip/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/DailyPlan.tsx`
- `contracts/openapi.yaml`
- `db/sql/1078_plan_open_trip.sql`
Tests:
- `apps/api/test/daily-plan-create.test.ts`
- `apps/web/src/components/fieldTrip.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-plan-open-trip.md`
- `docs/reference/relations-map.md`
- `docs/specs/plan-open-trip.md`
