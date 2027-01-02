# Task options: D6 default start and comment edit window (AUD-WF-03-DEFAULT-START-TE-MOS, AUD-WF-07-COMMENT-EDIT-15MIN)

Migration 5157 (mirror `db/sql/202701021239_task_options.sql`, byte-identical). Settings > Workflow > Task options. Both options are OFF by default. No new permission key, no new table.

Source: `docs/spec/stories-workflow.md`, WF-03 ("the default start date is today (or the TE MOS date for D6)") and WF-07 ("comments cannot be edited after 15 minutes and cannot be deleted", marked ASSUMPTION). The engine did neither: `wf_start` always defaulted to today and a comment could not be changed at all.

## Setting

`workflow.task_options` = `{"d6_start_from_te_mos": false, "comment_edit_minutes": 0}`. Guarded key (`settings_guarded_keys`): changed only through `admin_set_task_options` (System Admin, reason, step-up, If-Match, audit `task_options_update` with before and after). `GET/PUT /settings/task-options`. A stored value of the wrong shape reads as the default.

## WF-03: D6 starts from the TE MOS date

- `wf_default_start(task)` returns today, except when the option is on and the task is D6: then the actual date of D5 (TE MOS) of the same site, when D5 has one that is between 2020-01-01 and today. Otherwise today.
- `wf_start` is patched in place (anchored, idempotent, from `pg_get_functiondef`): `d date := coalesce(p_start, public.wf_default_start(p_task))`. A date given by the caller is never replaced; the historical import paths pass one and are unchanged. The existing checks (not in the future, not before 2020) still apply.
- The task drawer does not send a start date, so the default applies there.

## WF-07: edit own comment for N minutes

- `comment_edit(comment, body)` (door, `PATCH /comments/{comment_id}`): the author only (403), only when `comment_edit_minutes` is above 0 (else 422), only while `now() < created_at + N minutes` (422), never a rejection note, never an empty text. It works for task comments and register-record comments (the same read check as reactions, `comment_visible`; 404 for a comment the caller cannot read).
- New column `comments.edited_at`; `Comment.edited_at` in the API. The comment keeps its time and its mentions; nobody is notified again. The audit row `comment_edit` keeps the old and the new text.
- A comment is still never deleted.
- Web: an Edit link on the author's own comment while it is inside the window (the server decides), an inline box, and an "Edited" chip.

## Tests

API (`apps/api/test/task-options.test.ts`, CI): setting rights and audit, `wf_default_start` cases (off, on, other task, D5 without date, future D5 date), the patched `wf_start`, comment edit (off, other author, empty, ok, audit, window, stranger, still one row). Web (`TaskOptions.test.tsx`): the section and the Edit link. Not run locally: the API suite and tsc go to CI.

## Tables, RLS, roles, keys, grants

None new. One column (`comments.edited_at`), one setting row, UPDATE of `comments(body, edited_at)` for `pmis_definer`, EXECUTE of the three admin/door functions for `pmis_app`.
