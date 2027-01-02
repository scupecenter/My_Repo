# ENG-17: register menu counters, new since your last visit

Spec note for PR #1538, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-17: register menu counters, new since your last visit
- Base branch: `main`
- Size: 26 files changed, 721 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021405_register_seen.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /new-counts (`apps/api/src/registers/registers.controller.ts`)
- POST /:key/seen (`apps/api/src/registers/registers.controller.ts`)

## Contract paths added
- /registers/new-counts
- /registers/{register_key}/seen

## Schema models added
- none

## Settings keys referenced
- common.loading
- ui.nc_title
- ui.nc_note
- ui.nc_enabled
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (4): new_count, nc_title, nc_note, nc_enabled
- ar (4): new_count, nc_title, nc_note, nc_enabled

## Tests added
- register menu counters (`apps/api/test/register-new-counts.test.ts`)
- counts 0 before the first visit, the changed records after an older marker, and 0 again once the register is opened (`apps/api/test/register-new-counts.test.ts`)
- is 404 for a register that does not exist (`apps/api/test/register-new-counts.test.ts`)
- Register menu counters (ENG-17, 0.15.1459) (`apps/web/src/components/navCounts.test.tsx`)
- shows nothing while the setting is off (`apps/web/src/components/navCounts.test.tsx`)
- counts per register, rolls up on a folded group, and clears when the register is opened (`apps/web/src/components/navCounts.test.tsx`)
- opening a register clears its own counter and leaves the others (`apps/web/src/components/navCounts.test.tsx`)
- Settings > Screens > Interface > Register menu counters (0.15.1459) (`apps/web/src/pages/settings/NavCountsSettings.test.tsx`)
- is off by default; the admin turns it on with a reason (`apps/web/src/pages/settings/NavCountsSettings.test.tsx`)
- is read only for a user who cannot edit display defaults (`apps/web/src/pages/settings/NavCountsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021405_register_seen/migration.sql`
- `apps/api/src/registers/registers.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/navCounts.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/settings/NavCountsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021405_register_seen.sql`
Tests:
- `apps/api/test/register-new-counts.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navCounts.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/NavCountsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-register-menu-counters.md`
