# feat(dashboard): HLC Fiber as its own card (migration 1050)

Spec note for PR #1043, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): HLC Fiber as its own card (migration 1050)
- Base branch: `main`
- Size: 15 files changed, 231 insertions(+), 90 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1050_dash_ops_hlc_fiber.sql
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
- en (6): readiness_title, readiness_hint, fiber_title, fiber_hint, fiber_done_of, fiber_done_hint
- ar (6): readiness_title, readiness_hint, fiber_title, fiber_hint, fiber_done_of, fiber_done_hint

## Tests added
- dashboard catalogue: HLC Fiber card (1050) (`apps/api/test/dashboard-hlc-fiber-card.test.ts`)
- lists the card once, before regions, and keeps the GECOL card (`apps/api/test/dashboard-hlc-fiber-card.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1050_dash_ops_hlc_fiber/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardReadiness.tsx`
- `contracts/openapi.yaml`
- `db/sql/1050_dash_ops_hlc_fiber.sql`
Tests:
- `apps/api/test/dashboard-hlc-fiber-card.test.ts`
- `apps/web/src/pages/dashboardReadiness.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-hlc-fiber-card.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-hlc-fiber-card.md`
