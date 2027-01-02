M9 Attendance off-site approval workflow (migration 9418): a queue of out-of-range punches waiting for a decision with their age and an overdue chip, one decision with one reason for many punches (all or nothing), notices to the approvers when one arrives and to the person when it is decided. Nothing is decided automatically. No new table or key.

## 2026-12-02 (Added): Off-range punch approval workflow (migration 9418)
**Added**
- A list of out-of-range punches waiting for a decision, with their age and an "overdue" marker.
- One decision with one reason for several punches together, all or nothing, and an audit record for each punch.
- A notice to the approvers when a punch arrives, and a notice to the person when it is decided.
**Decisions**
- No automatic approval or rejection. No new table and no new permission key; existing notification types only.
