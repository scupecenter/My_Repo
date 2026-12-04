# VIS-1: Site Engineer sees only assigned sites (per-role site scope)

Spec note for PR #1588, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: VIS-1: Site Engineer sees only assigned sites (per-role site scope)
- Base branch: `main`
- Size: 17 files changed, 816 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 1482_site_scope.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- sscope.title
- sscope.note
- sscope.roles
- sscope.roles_hint
- sscope.mode_all
- sscope.mode_assigned
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (1): section_screens_site-scope
- ar (1): section_screens_site-scope

## Tests added
- VIS-1 migration 1482 (`apps/api/test/site-scope.test.ts`)
- has the functions, the grants and the patched policies (`apps/api/test/site-scope.test.ts`)
- seeds the setting with the two Site Engineer roles assigned, and validates the section (`apps/api/test/site-scope.test.ts`)
- VIS-1 behaviour (`apps/api/test/site-scope.test.ts`)
- an engineer with no assignment sees no site; an assignment shows that site only, with all its tasks (`apps/api/test/site-scope.test.ts`)
- the assignee holds entry only on the tasks of the assignment stage (`apps/api/test/site-scope.test.ts`)
- the assignment lasts across days, ends when the stage is done, and moves with a reassignment (`apps/api/test/site-scope.test.ts`)
- a removed row gives no access (`apps/api/test/site-scope.test.ts`)
- a role set to all is not narrowed, and switching a role back and forth follows the setting (`apps/api/test/site-scope.test.ts`)
- Site scope setting (`apps/web/src/pages/settings/SiteScopeSettings.test.tsx`)
- defaults the two Site Engineer roles to assigned sites and every other role to all sites (`apps/web/src/pages/settings/SiteScopeSettings.test.tsx`)
- lists the roles with a mode each, lets one be changed, and enables Save (`apps/web/src/pages/settings/SiteScopeSettings.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1482_site_scope/migration.sql`
- `apps/web/src/api/siteScope.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/screenSettings.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SiteScopeSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `db/sql/1482_site_scope.sql`
Tests:
- `apps/api/test/site-scope.test.ts`
- `apps/web/src/pages/settings/SiteScopeSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-site-scope.md`
