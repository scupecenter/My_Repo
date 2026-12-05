# Comment edit for 15 minutes with history (WF-07)

Source: owner decision 2026-12-05 on the auditor finding AUD-WF-07-COMMENT-EDIT-15MIN: "yes, 15 minutes with the edit history kept". Story WF-07 (`docs/spec/stories-workflow.md`) had this as an assumption and nothing was built.

## What exists (reused)
- The `comments` table (task comments and register-record comments), the read check `comment_visible` (a comment the caller cannot read is 404), and the definer-owned write doors `comment_react`, `comment_set_resolved` (migration 0346) that this change follows.
- `CommentsPanel` (`components/Comments.tsx`) used by the task drawer and the register drawer, and `CommentDto` of the workflow service, which both comment lists share.
- The audit log writer `log_audit_write`.

## What changes
- A comment gets `edited_at` (null until the first edit) and `edit_history` (jsonb array, oldest first, each entry the text an edit replaced and the time it was replaced). No new table, no new permission key.
- `comment_edit(comment, body)` is the only way to change a comment text. It checks readability, that the caller is the author (403 `action_forbidden` otherwise), that 15 minutes have not passed since the comment was written (409 `invalid_transition` after), and that the new text is 1 to 4000 characters (422). The same text again changes nothing. Each real edit is audited (action `comment_edit`, before and after text).
- `PUT /comments/{comment_id}` with `{body}` returns the comment. Mentions already notified, the field, the thread parent, reactions and the resolved mark are not touched; a rejection note is not edited.
- The Comment object carries `edited_at` and `edit_history` for everyone who can read the comment, so the earlier texts are open to readers, not hidden.
- Web: the author sees an Edit button on their own comment for 15 minutes (the server decides, the button only hides after the window), an inline box with Save and Cancel, and an "Edited" chip that opens the earlier texts. Task and register comments alike. English and Arabic strings.

## Limits
- The 15 minutes is fixed in the database function, as the story states it; it is not a Settings value. Making it one is a separate decision.
- Comments stay undeletable.
