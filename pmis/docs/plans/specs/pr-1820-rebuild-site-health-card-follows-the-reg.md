# Rebuild: site health card follows the region filter (DB-3)

Spec note for PR #1820, extracted from the diff against its base branch (`feat/site-health-r`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: site health card follows the region filter (DB-3)
- Base branch: `feat/site-health-r`
- Size: 16 files changed, 117 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- `apps/web/src/api/siteHealth.ts`
- `apps/web/src/components/HealthChip.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/dashboardSiteHealth.tsx`
Tests:
- `apps/web/src/components/healthChip.test.tsx`
- `apps/web/src/pages/dashboardSiteHealth.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-health-chip.md`
- `docs/changelog-fragments/2026-11-29-site-health-region-filter.md`
- `docs/reference/relations-map.md`
- `docs/spec/health-chip.md`
