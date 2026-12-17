# U-02: task approvals and register approvals in the pending-decisions list

Status: built in this PR, stacked on the pending-decisions list (4385). One additive function; no table, role or permission key.

## Problem
The pending-decisions list read eight request tables. The two biggest queues of decisions were not in it: tasks waiting at review or approval (Approvals inbox) and register records waiting at review or approval.

## What changed
`pending_decisions_work(text[], integer)` (migration 4530) returns the same row shape for two kinds:

| kind | read | decided on |
|---|---|---|
| task_approval | task_instances in review/approval, regions of approvals.view and sites.view, caller is the actable holder (all_members: an open vote; otherwise eligible and the level is pinned to the caller, to nobody, or to someone no longer eligible; a System Admin sees every task waiting at review or approval, with or without a holder) | /approvals |
| register_approval | current register_records in review/approval, view right and regions of the register or a global record, same actable test over reg_is_eligible and register_level_voters | /registers/:key/records/:id |

The API appends these rows to the list from `pending_decisions`. Counts, kind filter and limit work as before. Entry-level rows where the caller only enters data are not decisions and are left out. The decision itself still goes through the existing doors.

## Added (LNK-S5 complete)
- Requester of a task row is the last submitter, read from `workflow_steps` (action submit), as the task inbox does.
- A System Admin sees every task and every register record waiting at review or approval, with or without a holder (the rows are still decided through the existing doors; the admin-wide view only lists them).

- Third kind `import_intake`: the pending rows of the data intake queue (`intake_staged`, status pending), one per name, read through the same gate as `intake_queue` (templates edit for all regions; a System Admin sees all). The decision stays per row through `intake_decide` on Settings > Template mapping > Review (`/admin/settings/mapping?tab=review`), so the list never decides or shows more than the queue itself.

- Fourth kind `steering_committee`: a steering-committee submission (12340) at committee stage, listed only for a caller who may actually vote on it through `steering_vote` (chair/member, or sponsor/PMO secretary when the resolved committee settings let them vote, active and in term; or a current alternate/delegate of such a seat when the settings allow it and the caller has no voting membership of their own). A seat that already voted is no longer pending. Observer/presenter, expired or suspended members, non-members and a System Admin without a seat see nothing - no admin bypass, as at the vote door. The door opens that decision file (`/pmo/steering-committee?submission=<id>`); the vote stays in the steering screen. No second inbox, no second vote, no new table, role, permission key, setting or trigger: eligibility reads the committee settings through `steering_settings_resolve`. Before 12340 lands the kind is absent, never unavailable.

## Not done
Nothing open in this step.
