# ENG-27: one shared comment engine

Migrations 3120 (switch), 3121 (engine), 3122 (system notes) and 3123 (thread actions). Mirrors in `db/sql/`, byte-identical.

## Audit of what existed (read-only, before the change)

Database, one table `comments` (task_id, or entity_type + entity_id for a register record), with `comment_mentions` and `comment_reactions`:

| Piece | Where | What it does |
|---|---|---|
| `wf_add_comment(task, body, mentions)` | 0015, 0040 | task comment: lock task, empty check, insert, mentions kept for people who can read `sites` in the region, `wf_notify`, audit `task_comment` |
| `reg_add_comment(key, record, body, mentions)` | 0031, 0040 | the same steps for a register record: visibility by the register module, no global records, insert on the stable entity id, `reg_notify`, audit `register_record_comment` |
| `comment_thread_attach(comment, parent, cell)` | 0833 | reply and field comment, called by the API after each door |
| `comment_visible`, `comment_react`, `comment_unreact`, `comment_set_resolved` | 0346 | already shared by both kinds; converted 2026-12-13 (3123, below) |
| rejection note inside `wf_reject` | 0015 | system note (`is_rejection_note`), no mentions, same transaction as the rejection |
| merge note inside register triage | 0340 | system note on the surviving record, same transaction as the triage |

API: `workflow.service` (`comments`, `addComment`, `commentDtos`, reactions, resolved) and `registers.service` (`comments`, `addComment`) each had their own list query, their own copy of the body schema and their own write-then-attach sequence.

Web: `useComments` / `useAddComment` (tasks), `useRegisterComments` / `useAddRegisterComment` (registers), the shared view component `Comments.tsx` and the task drawer wrapper. The routes are unchanged, so the web needs no change except the switch.

Not comments: the `messages` module (direct messages) is a different system and stays as it is.

## The engine

- Database: `comment_post(kind, ref, key, body, mentions, parent, cell)` is the one write door for `kind` task and `register_record`. Off, it calls the two legacy doors and `comment_thread_attach` unchanged. On, one body does the steps once with the same module, region and `view` checks, error codes, notification texts and audit actions. The attach runs in the same call, so a refused reply writes no comment.
- API: `apps/api/src/comments/comment-engine.ts` holds the one body schema, the one list query (`listCommentRows`), the write door call (`commentPostSql`, `postComment`), the thread-action door call (`commentThreadActionSql`), the thread settings doors (`commentThreadsStateSql`, `adminSetCommentThreadsSql`) and the read of the written row. Both services use it; no service calls a legacy comment door directly.
- Thread actions (migration 3123): react, unreact, resolve and unresolve go through `comment_thread_action(action, comment, emoji, resolved)` behind the same switch. Off, it calls `comment_react` / `comment_unreact` / `comment_set_resolved` unchanged. On, one body: the same `comment_visible` check, the same emoji rule and message, the same reaction insert/delete and resolved update. Storage is unchanged (`comment_reactions`, the `comments` parent/cell/resolved columns, the `comments.threads` setting and its 0833 doors).
- Switch: `ui.features.comment_engine.enabled`, default off, Settings > Screens > Interface (admin guard, reason, If-Match, audit as for every `ui.features` section).

## Interface (published)

- SQL: `comment_engine_enabled() -> boolean` (definer only); `comment_post(p_kind text, p_ref uuid, p_key text, p_body text, p_mentions uuid[], p_parent uuid, p_cell text) -> uuid` and `comment_thread_action(p_action text, p_comment uuid, p_emoji text, p_resolved boolean) -> void`, EXECUTE to the app role like `wf_add_comment`.
- TypeScript: `commentSchema`, `listCommentRows(tx, target, query)`, `commentPostSql(target, body, mentions)`, `postComment(tx, target, body, mentions)`, `commentThreadActionSql(action, commentId, emoji)`, `commentThreadsStateSql()`, `adminSetCommentThreadsSql(...)`, `commentRowById(tx, id)`; `CommentTarget = { kind: 'task', id } | { kind: 'register_record', id, key }`.
- Adding a third kind later means one branch in `comment_post` and one branch in `listCommentRows`.

## Access

Nothing is widened. The new function applies the visibility checks of the door it replaces for that kind. The legacy doors keep their grants and stay callable.

## System notes (migration 3122)

The rejection note in `wf_reject` (0015) and the merge note in `reg_triage_act` (0340) used to insert into `comments` themselves. Both now call `comment_system_note(task, entity_type, entity_id, region, author, body, rejection)`, which does that one INSERT (same columns and values, so the rows are identical). A system note has no mentions or notification, as before. The two functions are patched in place with marker checks that raise if the marker is missing; a later whole-function replacement by another migration goes back to the direct INSERT with the same result. The helper is definer only.

## Parity proof

`apps/api/test/comment-engine.test.ts` runs the same script with the switch off and on and requires identical observable results, including the thread actions: react (idempotent, second reactor), a stranger (404), an unsupported emoji (422), unreact, resolve, unresolve and resolve again, with the final reactions and resolved state read back.
