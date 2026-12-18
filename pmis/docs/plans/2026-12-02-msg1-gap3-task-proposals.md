# MSG-1 GAP-3: propose a task from a message

Stacked on M1 (#1916, branch `m1-open-messaging`). Migration 2895 (prisma dir and db/sql file carry the same number).

HOLD: one new table with RLS - `message_task_proposals` (members of the thread read; writes only through the doors). No permission key, role or grant.

## What it does
Any member of a thread proposes a task from one of its messages (the title defaults to the message text). The thread lists its proposals. The proposer withdraws a pending one. A member links a pending proposal to an EXISTING task - exactly the `meeting_decision_link_task` pattern of 2120: the task must exist. `GET /messages/task-proposals/for-task/{task_id}` gives the members of the source thread the source messages of a task, so a task view can show "from a message".

## No ad-hoc creation
The system has no ad-hoc task creation: task instances are spawned by the site flow (2120 says so). A proposal therefore never creates a task. Whether such a creation path is wanted is a future decision for the owner.

## How
- Table `message_task_proposals` (thread, message, proposer, title 1..200, status pending/linked/withdrawn, task_id, linked_by/at), RLS: `msg_is_participant(thread_id)`.
- Doors `msg_task_propose`, `msg_task_proposal_list`, `msg_task_proposal_withdraw` (the proposer, while pending), `msg_task_proposal_link_task` (a member; the task must exist), `msg_task_proposal_for_task`; audited like the meeting door; granted to pmis_app.
- API and contract 0.15.2895; schema.d.ts regenerated.
- Web: "Propose a task" on every message bubble (a small dialog with the title), a "Task proposals" bar over the composer (list, withdraw, link by task id - the same input shape as the meetings screen); mocks keep the proposals per thread.

## Tests
db-security `tests/db-security/cases/MSG3_task_proposals.sql` (Carol sees nothing, no direct write, the doors refuse a non-member, the proposer withdraws, a member lists; fixtures MSG_ORIG and TP_ALICE). Web test: propose, link an existing task, withdraw another. CI runs both.
