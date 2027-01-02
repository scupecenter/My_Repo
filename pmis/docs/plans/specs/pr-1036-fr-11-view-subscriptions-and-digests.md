# FR-11: view subscriptions and digests

Spec note for PR #1036, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-11: view subscriptions and digests
- Base branch: `main`
- Size: 22 files changed, 870 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021338_view_subscriptions.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /me/view-subscriptions (`apps/api/src/views/saved-views.controller.ts`)
- POST /me/view-subscriptions/digest (`apps/api/src/views/saved-views.controller.ts`)
- PUT /saved-views/:id/subscription (`apps/api/src/views/saved-views.controller.ts`)
- DELETE /saved-views/:id/subscription (`apps/api/src/views/saved-views.controller.ts`)

## Contract paths added
- /me/view-subscriptions
- /me/view-subscriptions/digest
- /saved-views/{id}/subscription

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (7): digest, digest_hint, digest_none, digest_daily, digest_weekly, digest_on, digest_off
- ar (7): digest, digest_hint, digest_none, digest_daily, digest_weekly, digest_on, digest_off

## Tests added
- view subscriptions (1163) (`apps/api/test/view-subscriptions.test.ts`)
- has the table with row security forced and the four functions (`apps/api/test/view-subscriptions.test.ts`)
- is on the data reset keep list (`apps/api/test/view-subscriptions.test.ts`)
- View subscriptions (FR-11) (`apps/web/src/pages/viewSubscriptions.test.tsx`)
- subscribes and unsubscribes from the view toolbar (`apps/web/src/pages/viewSubscriptions.test.tsx`)
- writes a digest only when due, with the change since the last one (`apps/web/src/pages/viewSubscriptions.test.tsx`)
- rejects a frequency that is not daily or weekly (`apps/web/src/pages/viewSubscriptions.test.tsx`)
- has the same savedViews digest keys in English and Arabic (`apps/web/src/pages/viewSubscriptions.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021338_view_subscriptions/migration.sql`
- `apps/api/src/views/saved-views.controller.ts`
- `apps/api/src/views/saved-views.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/views.ts`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/ViewDigestRunner.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/dashboardPins.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021338_view_subscriptions.sql`
Tests:
- `apps/api/test/view-subscriptions.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/viewSubscriptions.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr11-view-digests.md`
- `docs/ops/data-reset.md`
