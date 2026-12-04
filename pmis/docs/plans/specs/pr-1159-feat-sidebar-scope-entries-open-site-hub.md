# feat: sidebar scope entries open Site Hub presets, old section routes redirect

Spec note for PR #1159, extracted from the diff against its base branch (`feat/site-hub`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: sidebar scope entries open Site Hub presets, old section routes redirect
- Base branch: `feat/site-hub`
- Size: 24 files changed, 650 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0997_site_hub_defaults.sql, 997_site_hub_defaults.sql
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
- en (13): title, hint, subtitle, scope, all, back, empty, site_hub, site_hub_hint, site_hub_pinned, site_hub_up, site_hub_down, site_hub_hidden
- ar (13): title, hint, subtitle, scope, all, back, empty, site_hub, site_hub_hint, site_hub_pinned, site_hub_up, site_hub_down, site_hub_hidden

## Tests added
- the site_hub section (0997): pinned 0 to 6, scope keys and hidden column numbers, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- Site Hub (0997) (`apps/web/src/components/siteHub.test.tsx`)
- shows one table, the scope filter picks the columns in the order chosen, and none chosen shows all (`apps/web/src/components/siteHub.test.tsx`)
- the settings editor limits pinned columns, reorders scopes and sets the default scopes (`apps/web/src/components/siteHub.test.tsx`)
- Site Hub sidebar presets (`apps/web/src/components/siteHub.test.tsx`)
- the old section route redirects to the Hub on that scope (`apps/web/src/components/siteHub.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0997_site_hub_defaults/migration.sql`
- `apps/web/src/App.tsx`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SiteHub.tsx`
- `apps/web/src/components/SiteHubEditor.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/0997_site_hub_defaults.sql`
- `db/sql/997_site_hub_defaults.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/components/siteHub.test.tsx`
- `apps/web/src/pages/siteBulkEdit.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pr-1156.md`
- `docs/changelog-fragments/2026-12-03-pr-1159.md`
