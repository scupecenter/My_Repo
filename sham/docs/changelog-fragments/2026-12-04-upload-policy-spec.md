## 2026-12-04: Specification of the "upload approver approval request" mode in the import upload policy
**Decisions**
- Specification and plan only, with no code change: a fourth value for the current upload-policy setting (`imports.upload_policy`) that holds the file that would have been rejected and requests the upload approver's approval instead of rejecting it. No new setting, and the default stays "enforce". No new permission or role.
