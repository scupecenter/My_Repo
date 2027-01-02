# UX-13 p2: table preferences on the server (migration 1401)

Spec note for PR #1371, extracted from the diff against its base branch (`feat/ux13-p1-card-notes`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-13 p2: table preferences on the server (migration 1401)
- Base branch: `feat/ux13-p1-card-notes`
- Size: 17 files changed, 654 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021623_user_table_prefs.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /table-prefs (`apps/api/src/me/table-prefs.controller.ts`)
- POST /table-prefs/import (`apps/api/src/me/table-prefs.controller.ts`)
- PUT /table-prefs/:screen (`apps/api/src/me/table-prefs.controller.ts`)

## Contract paths added
- /me/table-prefs
- /me/table-prefs/import
- /me/table-prefs/{screen}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- UX-13 phase 2: server table prefs (`apps/web/src/lib/tablePrefs.test.ts`)
- reads only the legacy browser keys of the given user, keyed by screen (`apps/web/src/lib/tablePrefs.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/202701021623_user_table_prefs/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/me/table-prefs.controller.ts`
- `apps/api/src/me/table-prefs.schema.ts`
- `apps/api/src/me/table-prefs.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/tablePrefs.ts`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021623_user_table_prefs.sql`
Tests:
- `apps/web/src/lib/tablePrefs.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-ux13-p2-table-prefs.md`
- `docs/specs/browser-to-server-storage.md`
