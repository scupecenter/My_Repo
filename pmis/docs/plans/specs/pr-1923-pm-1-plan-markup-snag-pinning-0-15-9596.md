# PM-1: Plan markup / snag pinning (0.15.9596)

Spec note for PR #1923, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: PM-1: Plan markup / snag pinning (0.15.9596)
- Base branch: `main`
- Size: 30 files changed, 2895 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021538_plan_markup.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /sites/:id/plans (`apps/api/src/plans/plans.controller.ts`)
- POST /sites/:id/plans (`apps/api/src/plans/plans.controller.ts`)
- GET /plans/:id (`apps/api/src/plans/plans.controller.ts`)
- GET /plans/:id/file (`apps/api/src/plans/plans.controller.ts`)
- DELETE /plans/:id (`apps/api/src/plans/plans.controller.ts`)
- POST /plans/:id/pins (`apps/api/src/plans/plans.controller.ts`)
- PATCH /pins/:id (`apps/api/src/plans/plans.controller.ts`)
- DELETE /pins/:id (`apps/api/src/plans/plans.controller.ts`)
- POST /plans/:id/markups (`apps/api/src/plans/plans.controller.ts`)
- DELETE /markups/:id (`apps/api/src/plans/plans.controller.ts`)

## Contract paths added
- /sites/{id}/plans
- /plans/{sheet_id}
- /plans/{sheet_id}/file
- /plans/{sheet_id}/pins
- /plans/{sheet_id}/markups
- /pins/{pin_id}
- /markups/{markup_id}

## Schema models added
- none

## Settings keys referenced
- common.loading
- pmk.title
- pmk.note
- pmk.enabled
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Plan markup (PM-1) (`apps/api/test/plan-markup.test.ts`)
- is off by default: every /plans endpoint answers 422 feature_disabled (`apps/api/test/plan-markup.test.ts`)
- the section is closed: an unknown key or a non-boolean is refused (`apps/api/test/plan-markup.test.ts`)
- uploads a sheet (PDF or image only), lists it with counts, and archives it with a reason, never deleting it (`apps/api/test/plan-markup.test.ts`)
- pins a snag of the same site (0-1 coordinates, a page of the sheet), moves it and hides it; a snag of another site is refused (`apps/api/test/plan-markup.test.ts`)
- adds markups with checked shapes and hides them (freehand 2 to 500 spots, others exactly 2, 0-1 spots, a #rrggbb color) (`apps/api/test/plan-markup.test.ts`)
- switching off hides the sheets again (422) without removing any of them (`apps/api/test/plan-markup.test.ts`)
- Plan markup (PM-1) (`apps/web/src/pages/planMarkup.test.tsx`)
- is off by default: the plans page says so and lists nothing (`apps/web/src/pages/planMarkup.test.tsx`)
- lists the sheets with their counts when on, and archives one only with a reason (`apps/web/src/pages/planMarkup.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021538_plan_markup/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/plans/plans.controller.ts`
- `apps/api/src/plans/plans.service.ts`
- `apps/web/package-lock.json`
- `apps/web/package.json`
- `apps/web/src/App.tsx`
- `apps/web/src/api/plans.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.plans.ts`
- `apps/web/src/mocks/handlers.qc.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/plans/PlanViewer.tsx`
- `apps/web/src/pages/plans/SitePlans.tsx`
- `apps/web/src/pages/settings/PlanMarkupSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021538_plan_markup.sql`
Tests:
- `apps/api/test/global-setup.ts`
- `apps/api/test/plan-markup.test.ts`
- `apps/web/src/pages/planMarkup.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-plan-markup-pins.md`
- `docs/specs/plan-markup-pins.md`
