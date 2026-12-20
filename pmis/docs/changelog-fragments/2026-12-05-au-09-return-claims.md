## 2026-12-05: Claimed tasks return when a user is deactivated (AU-09)

**Added**
- When a user account is deactivated, by any path, their open claimed tasks (open, entry, review, approval) return to the pool, with an audit record for each task and a summary record. A temporarily suspended account keeps its tasks.
- A new setting in Settings > Security > Limits: `users.return_claims_on_deactivation` (1 enabled, which is the default, 0 disabled).

**Security**
- The function is SECURITY DEFINER owned by `pmis_definer`, with no new permission key and no extra grants.
