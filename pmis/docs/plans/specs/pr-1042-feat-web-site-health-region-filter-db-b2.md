# feat(web): site health region filter (DB-B2) + health score chip on the Site page (R2-15)

Spec note for PR #1042, extracted from the diff against its base branch (`feat/dash-site-health`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): site health region filter (DB-B2) + health score chip on the Site page (R2-15)
- Base branch: `feat/dash-site-health`
- Size: 19 files changed, 137 insertions(+), 30 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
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
- en (5): extra_health_chip, extra_health_chip_hint, title, hint, label
- ar (5): extra_health_chip, extra_health_chip_hint, title, hint, label

## Tests added
- Health score chip (R2-15) (`apps/web/src/components/healthChip.test.tsx`)
- shows the score and colour of the site, with the factors in its hover text (`apps/web/src/components/healthChip.test.tsx`)
- shows nothing when the site is unknown or the personal switch is off (`apps/web/src/components/healthChip.test.tsx`)
- follows the dashboard region filter (DB-B2) (`apps/web/src/pages/dashboardSiteHealth.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/siteHealth.ts`
- `apps/web/src/components/HealthChip.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/dashboardSiteHealth.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/web/src/components/healthChip.test.tsx`
- `apps/web/src/pages/dashboardSiteHealth.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-health-chip.md`
- `docs/changelog-fragments/2026-11-29-site-health-region-filter.md`
- `docs/reference/relations-map.md`
- `docs/spec/health-chip.md`
