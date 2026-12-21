# Comment threads (N-062)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Migration 0833 (db/sql 833_comment_threads.sql), contract 0.15.833. Additive only.

- **Data**: `comments.parent_id` (a reply, one level, same record) and `comments.cell_key` (the field a comment is about). Setting `comments.threads` {enabled true, notify_parent_author true}. Functions `comment_threads_value`, `comment_threads_state`, `admin_set_comment_threads` (reason and step-up, audited) and `comment_thread_attach`, called by the API in the same transaction as `wf_add_comment` and `reg_add_comment`. No new table, no change to who can read or write comments.
- **API**: `parent_id` and `cell_key` on both POST comment bodies and on the Comment object; `GET` and `PUT /settings/comment-threads`.
- **Web**: CommentsPanel shows replies under the first comment, a Reply button (tip and aria-label) and an About-field select in TaskDrawer and RegisterDrawer. Settings > Alerts > Comment threads. EN and AR with RTL.
- **Off**: new replies and field comments are refused (422). Existing comments read as before.
- **Tests**: apps/api/test/comment-threads.test.ts, CommentThreads.test.tsx, e2e/comment-threads.spec.ts (EN/AR).
- Customer docs: `docs/customer/comment-threads.md`.
