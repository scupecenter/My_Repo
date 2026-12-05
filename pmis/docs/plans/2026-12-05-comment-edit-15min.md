# Plan: comment edit for 15 minutes with history (WF-07)

Migration 8032 (mirror `db/sql/8032_comment_edit.sql`), contract 0.15.8032. Spec `docs/spec/comment-edit-15min.md`.

1. Database: `edited_at`, `edit_history` on `comments`, function `comment_edit` (definer, author only, 15 minutes, audited), grants.
2. API: `WorkflowService.editComment`, `PUT /comments/:id` in the tasks controller (the reactions and resolved doors live there), `commentDtos` reads the two new columns for every comment list.
3. Contract: `PUT /comments/{comment_id}`, `Comment.edited_at`, `Comment.edit_history`, history line 0.15.8032; `schema.d.ts` by hand.
4. Web: `useCommentEdit`, Edit and history in `CommentsPanel`, wired in `TaskDrawer` and `RegisterDrawer`, mock handler, real API route list, EN and AR strings.
5. Tests: `apps/api/test/comment-edit.test.ts` (history, author only, window, stranger 404, register comment; CI only), `pages/commentEdit.test.tsx`.
6. Docs: story WF-07 line, spec, HANDOVER row, Arabic changelog fragment.
