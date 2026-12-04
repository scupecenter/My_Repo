# R2-11: needs-reply list and comment emoji settings

Spec note for PR #1034, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R2-11: needs-reply list and comment emoji settings
- Base branch: `main`
- Migration: 1162_comment_needs_reply 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/workflow/comment-settings.controller.ts`
- `apps/api/src/workflow/comment-settings.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/NeedsReplyCard.test.tsx`
- `apps/web/src/components/NeedsReplyCard.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/CommentSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
## Tests
- `apps/api/test/comment-needs-reply.test.ts`
- `apps/web/src/components/NeedsReplyCard.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-needs-reply-list.md`
