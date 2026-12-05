# feat(web): Issues by cause card uses the shared No access line

Spec note for PR #1085, extracted from the diff against its base branch (`feat/shared-no-access`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): Issues by cause card uses the shared No access line
- Base branch: `feat/shared-no-access`
- Size: 29 files changed, 460 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 980_dash_issue_causes.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /issues/stage-causes (`apps/api/src/issues/issue-stopped.controller.ts`)

## Contract paths added
- /issues/stage-causes

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (12): title, hint, unavailable, none, sites, blocked, late, on_track, category, manual, no_reason, source
- ar (12): title, hint, unavailable, none, sites, blocked, late, on_track, category, manual, no_reason, source

## Tests added
- dashboard catalogue: Issues by cause card (0980) (`apps/api/test/dashboard-issue-causes-card.test.ts`)
- lists the card once, before regions, and keeps the issues and GECOL cards (`apps/api/test/dashboard-issue-causes-card.test.ts`)
- Dashboard card: Issues by cause (`apps/web/src/pages/dashboardIssueCauses.test.tsx`)
- counts every site by category, shows the manual issues beside it and links to the sites (`apps/web/src/pages/dashboardIssueCauses.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0980_dash_issue_causes/migration.sql`
- `apps/api/src/issues/issue-stopped.controller.ts`
- `apps/api/src/issues/issue-stopped.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/dashboardApprovals.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardIssueCauses.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPermits.tsx`
- `apps/web/src/pages/dashboardQuality.tsx`
- `apps/web/src/pages/dashboardReadiness.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `contracts/openapi.yaml`
- `db/sql/980_dash_issue_causes.sql`
Tests:
- `apps/api/test/dashboard-issue-causes-card.test.ts`
- `apps/web/src/pages/dashboardIssueCauses.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-issue-causes-card.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-issue-causes-card.md`
