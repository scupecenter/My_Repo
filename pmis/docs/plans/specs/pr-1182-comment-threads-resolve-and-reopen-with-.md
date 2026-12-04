# Comment threads: resolve and reopen with who and when, collapsed view, open-only filter (N-062)

Spec note for PR #1182, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Comment threads: resolve and reopen with who and when, collapsed view, open-only filter (N-062)
- Base branch: `main`
- Size: 23 files changed, 569 insertions(+), 76 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1049_comment_resolve.sql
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
- crs.title
- crs.note
- crs.collapse
- crs.open_only
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (9): open_only, show_all, open_count, resolved_at, expand, collapse, replies_n, title, note
- ar (9): open_only, show_all, open_count, resolved_at, expand, collapse, replies_n, title, note

## Tests added
- tells the author when another person resolves or reopens the thread, once per change, never about their own change (1049) (`apps/api/test/comment-threads.test.ts`)
- ${locale}: resolve, collapse, open-only filter and reopen (`apps/web/e2e/comment-resolve.spec.ts`)
- resolving a comment thread (N-062) (`apps/web/src/pages/commentResolve.test.tsx`)
- shows a resolved thread collapsed, names who and when, and expands it (`apps/web/src/pages/commentResolve.test.tsx`)
- filters to the open threads and counts them (`apps/web/src/pages/commentResolve.test.tsx`)
- keeps a thread open on screen right after the person resolves it (`apps/web/src/pages/commentResolve.test.tsx`)
- follows the setting: no collapse, and open threads only (`apps/web/src/pages/commentResolve.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1049_comment_resolve/migration.sql`
- `apps/web/src/api/commentResolve.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/CommentResolveSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1049_comment_resolve.sql`
Tests:
- `apps/api/test/comment-threads.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/comment-resolve.spec.ts`
- `apps/web/src/pages/commentResolve.test.tsx`
- `apps/web/src/pages/phase4b.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-comment-resolve.md`
- `docs/customer/README.md`
- `docs/customer/comment-resolve.md`
- `docs/reference/relations-map.md`
