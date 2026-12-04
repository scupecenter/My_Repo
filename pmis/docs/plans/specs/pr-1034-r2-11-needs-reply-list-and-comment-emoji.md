# R2-11: needs-reply list and comment emoji settings

Spec note for PR #1034, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R2-11: needs-reply list and comment emoji settings
- Base branch: `main`
- Size: 25 files changed, 959 insertions(+), 86 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1162_comment_needs_reply.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/comments (`apps/api/src/workflow/comment-settings.controller.ts`)
- PUT /settings/comments (`apps/api/src/workflow/comment-settings.controller.ts`)
- GET /comments/needs-reply (`apps/api/src/workflow/comment-settings.controller.ts`)

## Contract paths added
- /settings/comments
- /comments/needs-reply

## Schema models added
- none

## Settings keys referenced
- admin.settings
- settings.audited

## Strings added (key names)
- en (7): title, note, emojis, days, needs_reply, needs_reply_title, needs_reply_open
- ar (7): title, note, emojis, days, needs_reply, needs_reply_title, needs_reply_open

## Tests added
- comment settings (1162) (`apps/api/test/comment-needs-reply.test.ts`)
- defaults to three emoji and a 30 day reply window (`apps/api/test/comment-needs-reply.test.ts`)
- R2-11 NeedsReplyCard (`apps/web/src/components/NeedsReplyCard.test.tsx`)
- shows nothing when no mention waits for a reply (`apps/web/src/components/NeedsReplyCard.test.tsx`)
- lists waiting comments with a link to the task or the register record (`apps/web/src/components/NeedsReplyCard.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1162_comment_needs_reply/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/workflow/comment-settings.controller.ts`
- `apps/api/src/workflow/comment-settings.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/NeedsReplyCard.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.x.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/settings/CommentSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1162_comment_needs_reply.sql`
Tests:
- `apps/api/test/comment-needs-reply.test.ts`
- `apps/web/src/components/NeedsReplyCard.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-needs-reply-list.md`
