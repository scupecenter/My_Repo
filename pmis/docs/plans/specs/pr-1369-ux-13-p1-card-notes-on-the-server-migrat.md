# UX-13 p1: card notes on the server (migration 1400)

Spec note for PR #1369, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-13 p1: card notes on the server (migration 1400)
- Base branch: `main`
- Size: 17 files changed, 705 insertions(+), 38 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1400_dash_card_notes.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /dashboard-card-notes (`apps/api/src/dashboard/dashboard-user-widgets.controller.ts`)
- POST /dashboard-card-notes/import (`apps/api/src/dashboard/dashboard-user-widgets.controller.ts`)
- PUT /dashboard-card-notes/:card (`apps/api/src/dashboard/dashboard-user-widgets.controller.ts`)

## Contract paths added
- /me/dashboard-card-notes
- /me/dashboard-card-notes/import
- /me/dashboard-card-notes/{card}

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- reads the legacy browser notes of one user, trimmed, and ignores empty or other users (`apps/web/src/components/CardTools.test.tsx`)
- shows the tools on a hovered card, saves a note on the server and prints with it (`apps/web/src/components/CardTools.test.tsx`)
- moves the old browser notes to the server once, without a second call (`apps/web/src/components/CardTools.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1400_dash_card_notes/migration.sql`
- `apps/api/src/dashboard/dashboard-user-widgets.controller.ts`
- `apps/api/src/dashboard/dashboard-user-widgets.schema.ts`
- `apps/api/src/dashboard/dashboard-user-widgets.service.ts`
- `apps/web/src/api/dashboardWidgets.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CardTools.tsx`
- `apps/web/src/lib/cardNotes.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/realApi.ts`
- `contracts/openapi.yaml`
- `db/sql/1400_dash_card_notes.sql`
Tests:
- `apps/web/src/components/CardTools.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-ux13-p1-card-notes.md`
- `docs/customer/server-preferences.md`
- `docs/specs/browser-to-server-storage.md`
