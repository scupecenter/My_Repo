# FR-12 slice 3: table layouts kept on the server

Spec note for PR #1214, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 3: table layouts kept on the server
- Base branch: `main`
- Size: 20 files changed, 709 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021406_user_screen_layouts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /screen-layouts (`apps/api/src/layouts/screen-layouts.controller.ts`)
- PUT /screen-layouts/:screen (`apps/api/src/layouts/screen-layouts.controller.ts`)
- DELETE /screen-layouts/:screen (`apps/api/src/layouts/screen-layouts.controller.ts`)

## Contract paths added
- /me/screen-layouts
- /me/screen-layouts/{screen}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- screen layouts (contract 0.15.1171) (`apps/api/test/screen-layouts.test.ts`)
- keeps the caller's own layout per screen, overwrites it, resets it and keeps it personal (`apps/api/test/screen-layouts.test.ts`)
- refuses a bad screen key, a bad body and an oversized layout (`apps/api/test/screen-layouts.test.ts`)
- prefsFromServer (FR-12 slice 3) (`apps/web/src/lib/tablePrefs.test.ts`)
- keeps the known columns in the stored order and drops unknown or forbidden ones (`apps/web/src/lib/tablePrefs.test.ts`)
- falls back to the default hidden columns when the server layout has none (`apps/web/src/lib/tablePrefs.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021406_user_screen_layouts/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/layouts/screen-layouts.controller.ts`
- `apps/api/src/layouts/screen-layouts.schema.ts`
- `apps/api/src/layouts/screen-layouts.service.ts`
- `apps/web/src/api/layouts.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021406_user_screen_layouts.sql`
Tests:
- `apps/api/test/screen-layouts.test.ts`
- `apps/web/src/lib/tablePrefs.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-s3-layouts.md`
- `docs/ops/data-reset.md`
