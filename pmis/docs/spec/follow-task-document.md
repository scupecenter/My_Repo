# Follow a task and a document (LNK-3)

Stacked on #1610 (R6, migration 1571). Off by default through the existing switch `follow_more.enabled`.

- Kinds: `task` (a task of a site, `task_instances`) and `document` (a site document slot, `document_slots`). Both can be switched on or off in Settings, Notifications, Follow, beside snag, issue and risk.
- Reading right: a task needs `view` on `sites` for its region. A document needs `view` on `sites.documents` for its region. Outside it the answer is 404 (403 when the module right is missing).
- Notice: one `followed_change` in-app notice per change, from the hourly step, only to people who can still read the item. Task fingerprint: state, due date, planned date, level, ball-in-court user. Document fingerprint: status and expiry date.
- Routes: `PUT` and `DELETE /tasks/{id}/follow`, `PUT` and `DELETE /document-slots/{id}/follow`. `GET /me/follows` lists them with a label.
- Migration 3953: the `watches.entity_type` check gains `task` and `document`; `follow_more_state`, `x_follow`, `x_unfollow` and `follow_change_alerts` are replaced in place; the `follow_more` settings section gains two keys. No new table, column, permission key, role or trigger.
- Not in this change: "follow with linked records" (the second step of gap 3), and the follow button on the task and document pages.
