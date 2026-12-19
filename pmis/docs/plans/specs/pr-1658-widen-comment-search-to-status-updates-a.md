# Widen comment search to status updates and meetings, and add comments on status updates (WH-29 item B)

Spec note for PR #1658, extracted from the diff against its base branch (`feat/wh29-automation-overview`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Widen comment search to status updates and meetings, and add comments on status updates (WH-29 item B)
- Base branch: `feat/wh29-automation-overview`
- Size: 24 files changed, 583 insertions(+), 151 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1606_su_comments.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- GET /:id/comments (`apps/api/src/status-updates/status-updates.controller.ts`)
- POST /:id/comments (`apps/api/src/status-updates/status-updates.controller.ts`)

## Contract paths added
- /status-updates/{update_id}/comments

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- status update comments (contract 0.15.1606) (`apps/api/test/su-comments.test.ts`)
- comments on a region update, refuses a team update, and the search finds the comment (`apps/api/test/su-comments.test.ts`)
- meetings search matches the comments of a meetings record with a deep link to the comment (`apps/api/test/su-comments.test.ts`)
- 0.15.1606: a comment on a meeting record or a status update is found and deep-links to the comment (`apps/web/src/components/CommandPalette.test.tsx`)
- WH-29 (0.15.1606): comments on an update, and a team update refuses them (`apps/web/src/pages/phase4b.test.tsx`)
- WH-29 (0.15.1606): a comment deep link opens the thread of the update and rings the comment (`apps/web/src/pages/phase4b.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1606_su_comments/migration.sql`
- `apps/api/src/search/search.service.ts`
- `apps/api/src/status-updates/status-updates.controller.ts`
- `apps/api/src/status-updates/status-updates.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/mocks/handlers.search.ts`
- `apps/web/src/mocks/handlers.x.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/StatusUpdates.tsx`
- `contracts/openapi.yaml`
- `db/sql/1606_su_comments.sql`
Tests:
- `apps/api/test/su-comments.test.ts`
- `apps/web/src/components/CommandPalette.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
- `apps/web/src/test/setup.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-su-comments-search.md`
- `docs/ops/automation-overview.md`
- `docs/reference/relations-map.md`
