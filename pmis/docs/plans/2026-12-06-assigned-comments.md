# Assigned comments (FT-38)

Migration 4286 (db/sql 202701021246_assigned_comments.sql, mirrored in apps/api/prisma/migrations/202701021246_assigned_comments), contract 0.15.4286. Additive only.

- **Data**: six columns on `comments` (`assignee_id`, `assigned_by`, `assigned_at`, `assignment_due_on`, `assignment_done_at`, `assignment_done_by`) and one partial index. No new table. Setting `comments.assigned` {enabled true, notify_assignee true, require_due_date false}, guarded like `comments.threads`. Functions `assigned_comments_value`, `assigned_comments_state`, `admin_set_assigned_comments`, `assigned_comment_json`, `comment_assign`, `comment_assignment_done`, `assigned_comments_list`.
- **API**: `assignee_id` and `assignment_due_on` on both POST comment bodies (a refusal writes no comment); `PUT /comments/{id}/assignment` (null assignee unassigns); `POST /comments/{id}/assignment/done` (done or reopen); `GET /assigned-comments?scope=mine|by_me&status=open|done|all`; `GET`/`PUT /settings/comments/assigned`. The Comment object carries `assignment`.
- **Rules**: the bar to assign is the bar to read the comment. The assignee must be an active user who can read the record. The assignee is notified (kind `assigned`) when the setting says so. Done or reopen: the assignee, the author or a System Admin. Every change is audited with a reason. Off in Settings refuses new assignments; existing ones read as before.
- **Web**: the comment thread shows the assignment chip with Mark done, Reopen and Unassign, an Assign box on each unassigned comment and an optional Assign-to on a new comment. My Work shows "Assigned comments" (mine or assigned by me, open, done or all; overdue marked) when there is something to show. Settings > Alerts > Assigned comments. EN and AR with RTL.
- **Tests**: apps/api/test/assigned-comments.test.ts, apps/web/src/pages/settings/AssignedComments.test.tsx.
- **Merge-held**: no new permission key, no new table and no public endpoint. The settings path is System Admin only (existing `admin.settings` right).
- Customer docs: `docs/customer/assigned-comments.md`.
