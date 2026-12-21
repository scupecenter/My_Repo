## 2026-12-01 (item 19): legal hold on a file or site
**Addition**
- A System Admin (or a delegate for all regions on editing document types) can place a legal hold on a file (all its versions) or on a whole site with a written reason, and lift it with a written reason. The record is not deleted and enters the audit log.
- During a hold the file cannot be withdrawn (cancelled) or moved to another slot, and a generated document for a held site cannot be voided; the answer is 409 `legal_hold`. Uploading a new version remains possible.
- Placing and lifting a hold require a recent extra verification (step-up) like the other admin routes. Archive rows have a lock button for admins only to place or lift a hold (on the file or the site) with a hover tooltip.
- Migration 1370 and a new `legal_holds` table with no new permission; the hold is closed by default (no hold until the admin places one). Project reset (actual execution) refuses with a clear message while any hold is active; holds must be lifted first. The dry run is unaffected.

## 2026-12-01 (item 20): document classification
**Addition**
- Each document type has a classification level: public, internal (the default, and everything stays as it is), or restricted. It is set in Settings > Documents > Document types with a reason, and published with the type.
- Files of a restricted type are opened only by: the System Admin, whoever uploaded the file, whoever holds the task (entry, review or final approval), and whoever has permission to view document types in the file's region. Others get 403 `restricted_document`.
- Every download is recorded in the audit log with the classification level. The zip file excludes restricted files from anyone who is not the System Admin, the uploader or a holder of the view permission; task holders open them one by one.
- Migration 1902: one column on an existing table, with no new table, no new permission and no EXECUTE for the application.
