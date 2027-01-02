## 2026-12-06: App marketplace approvals and version registers (FT-32 part 2)
**Decisions**
- Separation of duties in the database: the action requester neither decides nor executes their request; decision and execution are for the System Admin only, and every step is recorded in the audit log.
**Added**
- Requests (install, remove, stop, resume, rollback) with a validity period, with withdrawal of the request before execution.
- A version register per part: the fingerprint, check result and date, compatibility range, dependencies and conflicts, and blocking activation on check failure or incompatibility.
- A recorded rollback restores the settings from the version snapshot without loss.
- The "Marketplace approvals" settings page (Arabic RTL and English): validity period, alerts, retention period.
- Two new tables (9401 and 9402) with row-level protection and database doors, and the routes `/settings/marketplace/*` (contract 0.15.5073).
**Open**
- The `system.contract_version` value is not set yet, so the compatibility range shows "unverified" and activating a version with a range is blocked until it is recorded.
