## 2026-12-03: System-admin notification function
**Added**
- Migration 9486 (above ENG-24): the `notify_admins()` function sends through `notify()` to `notify_admin_ids()`; no new table or permission, execution only for pmis_definer and pmis_app. The function verifies the caller inside the database: a signed-in user or a signed job. It depends on migration 4919.
