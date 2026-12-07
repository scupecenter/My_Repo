# Spec: approver stand-in prompt (extras item 10)

Status: built, web only. The brief was one line ("approver stand-in prompt via delegations"); this reading is the builder's choice and is open to change.

- Shown on Approvals when: the caller may open the Delegation screen (`admin.delegation` view), the list has at least one waiting item, the caller has no active delegation as the granting person, and it was not dismissed today (local storage, per day).
- Action: link to `/admin/delegation?grant=1`, which opens the existing grant dialog with nothing preset.
- No migration, no API change, no permission change. Delegations stay as they are: a System Admin delegates, others only pass on what was delegated to them.
