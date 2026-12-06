# R3-4: table paste limit as a setting (mig 1721)

Spec note for PR #1750, extracted from the diff against its base branch (`feat/e4-table-paste`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-4: table paste limit as a setting (mig 1721)
- Base branch: `feat/e4-table-paste`
- Size: 22 files changed, 693 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1721_paste_limit.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/settings/paste-limit.controller.ts`)
- PUT / (`apps/api/src/settings/paste-limit.controller.ts`)

## Contract paths added
- /settings/paste-limit

## Schema models added
- none

## Settings keys referenced
- admin.settings
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (3): title, note, max_cells
- ar (3): title, note, max_cells

## Tests added
- R3-4 paste limit (contract 0.15.1721) (`apps/api/test/r34-paste-limit.test.ts`)
- paste limit (contract 0.15.1721, R3-4): reads the default 500, admin-only write, range rule, audit (`apps/api/test/r34-paste-limit.test.ts`)
- paste limit (`apps/web/src/pages/settings/pasteLimit.test.tsx`)
- shows 500 by default, saves with a reason and moves the version (`apps/web/src/pages/settings/pasteLimit.test.tsx`)
- the server refuses a limit outside 50 to 5000, a missing reason and a stale version (`apps/web/src/pages/settings/pasteLimit.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1721_paste_limit/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/paste-limit.controller.ts`
- `apps/api/src/settings/paste-limit.schema.ts`
- `apps/api/src/settings/paste-limit.service.ts`
- `apps/web/src/api/pasteLimit.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/SitesWideTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/PasteLimit.tsx`
- `contracts/openapi.yaml`
- `db/sql/1721_paste_limit.sql`
Tests:
- `apps/api/test/r34-paste-limit.test.ts`
- `apps/web/src/pages/settings/pasteLimit.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-paste-limit.md`
- `docs/customer/table-paste-limit.md`
- `docs/spec/R3-4-paste-limit.md`
