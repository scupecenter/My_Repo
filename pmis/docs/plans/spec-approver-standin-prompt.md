# Spec: approver stand-in prompt (extras item 10)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.


Status: built, web only. The brief was one line ("approver stand-in prompt via delegations"); this reading is the builder's choice and is open to change.

- Shown on Approvals when: the caller may open the Delegation screen (`admin.delegation` view), the list has at least one waiting item, the caller has no active delegation as the granting person, and it was not dismissed today (local storage, per day).
- Action: link to `/admin/delegation?grant=1`, which opens the existing grant dialog with nothing preset.
- No migration, no API change, no permission change. Delegations stay as they are: a System Admin delegates, others only pass on what was delegated to them.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Prompt on Approvals when caller can open Delegation, list has a waiting item, no active delegation as granter, and not dismissed today (per-day local storage) | pages/Approvals.tsx (standin-open link); pages/approverStandIn.test.tsx |
| 2 | Action links to /admin/delegation?grant=1 which opens the grant dialog with nothing preset | Approvals.tsx line 45 |
| 3 | No migration, API or permission change | web only on main |
