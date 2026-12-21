## 2026-12-06: Staff registry administration (GAP2-16)
**Added**
- A new "Staff registry" tab within Users and roles: search and filtering by team, region and status with paging, adding an employee and editing a line, disabling, reactivating and bulk disabling, and TPL-STAFF import with a preview before applying, all with a documented reason, a step-up check and in the audit log. Disabling disables the linked account and ends its sessions, and the last active System Admin cannot be disabled.
**Security**
- The new routes are for supervisors only (the System Admin or a holder of users.edit for all regions), like the other registry doors. No new permission key and no change to roles or RLS.
