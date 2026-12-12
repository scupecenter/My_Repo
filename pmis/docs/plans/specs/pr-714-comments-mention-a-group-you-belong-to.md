# Comments: mention a group you belong to

Spec note for PR #714, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Comments: mention a group you belong to
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/common/mentions.ts`
- `apps/api/src/notifications/notification-personal.controller.ts`
- `apps/api/src/notifications/notification-personal.service.ts`
Web:
- `apps/web/src/api/notificationPersonal.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/MentionGroups.test.tsx`
- `apps/web/src/lib/x.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/web/src/components/MentionGroups.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr714-comments-mention-a-group-you-belong-to.md`
- `docs/customer/comment-box-extras.md`
