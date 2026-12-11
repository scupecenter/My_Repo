## Record lock links

### تعديل
- A lock or unlock now notifies its people (migration 10202, contract 0.15.10202): the site's followers, a task's site followers, a snag's found, fixed and approved people, a document's site followers, and the System Admins for a PMO object, through the existing `followed_change` kind, gated by `locks.records.notify_followers` (default ON). A company has nobody to notify on main.
- The lock and unlock events of one record are readable (`GET /entity-locks/events`, newest first, at most 100) from the audit log, and shown as a filtered lock-only view on the site activity tab, the task drawer's history section, the company page and each snag.
- No new notification type, no new setting, no permission change.
