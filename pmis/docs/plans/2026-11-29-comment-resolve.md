# Comment thread resolve

- A thread (the first comment and its replies) is resolved or reopened with the existing `PUT`/`DELETE /comments/{id}/resolved`; the state is `comments.resolved_at` and `resolved_by`.
- `CommentsPanel` shows a resolved thread collapsed to one line (author, text, replies, who and when) with Show the thread; a person who just resolved a thread keeps it open on screen.
- Filter: "Open threads only" with a count of open threads of the total, in the same panel.
- Migration 1049: `comment_set_resolved` tells the author of the first comment (kind `mention`) when another person resolves or reopens, through `wf_notify` or `reg_notify`, only when the author can read the record; it follows `comments.threads.notify_parent_author`.
- Settings: ui.features section `comment_resolve` {`collapse`, `open_only`}, second card of Settings > Alerts > Comment threads.
- Permission: unchanged, the bar to resolve is the bar to read and comment.
- Tests: commentResolve.test.tsx, comment-threads.test.ts, ui-features.test.ts, Playwright comment-resolve.spec.ts.
