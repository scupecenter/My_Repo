# feat(dashboard): per-role dashboard views, set in Settings (FINAL-D5)

Spec note for PR #1325, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): per-role dashboard views, set in Settings (FINAL-D5)
- Base branch: `main`
- Size: 21 files changed, 522 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1291_dash_role_views.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- drv.title
- drv.note
- drv.enabled_hint
- drv.enabled
- drv.restrict_hint
- drv.restrict
- drv.full
- drv.tab_hint
- drv.cards
- drv.card_hint
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- per-role dashboard views (`apps/web/src/api/dashRoleViews.test.ts`)
- is off by default, so nothing changes (`apps/web/src/api/dashRoleViews.test.ts`)
- narrows the tabs to the role and never widens them (`apps/web/src/api/dashRoleViews.test.ts`)
- several roles show the union, and a role with no entry shows everything (`apps/web/src/api/dashRoleViews.test.ts`)
- a card is hidden only when every held role hides it (`apps/web/src/api/dashRoleViews.test.ts`)
- the own saved layout wins (`apps/web/src/api/dashRoleViews.test.ts`)
- DashRoleViewsSettings seed (`apps/web/src/pages/settings/DashRoleViewsSettings.test.tsx`)
- ships off with the four default roles (`apps/web/src/pages/settings/DashRoleViewsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1291_dash_role_views/migration.sql`
- `apps/web/src/api/dashRoleViews.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/settings/DashRoleViewsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1291_dash_role_views.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/api/dashRoleViews.test.ts`
- `apps/web/src/pages/settings/DashRoleViewsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-dash-role-views.md`
- `docs/customer/README.md`
- `docs/customer/dash_role_views.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-role-views.md`
