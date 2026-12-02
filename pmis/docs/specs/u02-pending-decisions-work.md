# U-02: task approvals and register approvals in the pending-decisions list

Status: built in this PR, stacked on the pending-decisions list (4385). One additive function; no table, role or permission key.

## Problem
The pending-decisions list read eight request tables. The two biggest queues of decisions were not in it: tasks waiting at review or approval (Approvals inbox) and register records waiting at review or approval.

## What changed
`pending_decisions_work(text[], integer)` (migration 4530) returns the same row shape for two kinds:

| kind | read | decided on |
|---|---|---|
| task_approval | task_instances in review/approval, regions of approvals.view and sites.view, caller is the actable holder (all_members: an open vote; otherwise eligible and the level is pinned to the caller, to nobody, or to someone no longer eligible; a System Admin also sees a level with no holder) | /approvals |
| register_approval | current register_records in review/approval, view right and regions of the register or a global record, same actable test over reg_is_eligible and register_level_voters | /registers/:key/records/:id |

The API appends these rows to the list from `pending_decisions`. Counts, kind filter and limit work as before. Entry-level rows where the caller only enters data are not decisions and are left out. The decision itself still goes through the existing doors.

## Not done
Requester is empty for tasks (the task inbox shows the submitter from workflow steps; not copied here).
