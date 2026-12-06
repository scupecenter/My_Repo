# FT-32 PART 2: marketplace approvals and release records

Contract 0.15.5073. Migrations 7222 (releases) and 7223 (requests). Page: Settings, `screens/marketplace-approvals` (System Admin).

## Requests
`marketplace_requests`: action install, remove, suspend, resume or rollback on a part key (`switch:x`). Status open, approved, declined, withdrawn, expired, applied. Open requests expire after `request_ttl_days` (lazy, at the top of each door). The requester can withdraw before apply.

## Role separation
Decide and apply are System Admin only. The requester can never decide or apply their own request. Enforced in the SQL doors, shown in the page. Every step is written with `log_audit_write`. Notices reuse kind `assignment_request`.

## Releases
`marketplace_releases`: version, fingerprint, scan status/result/date, compat range, depends_on, conflicts, settings snapshot, enabled. A release whose scan has not passed (a passed scan needs fingerprint, result and a past scan date as evidence), an incompatible range, a missing dependency or a conflict cannot be enabled. `system.contract_version` unset means the range is unverified and a range-bound release cannot be enabled.

## Rollback
A rollback request names a release. Apply checks compatibility, then restores the release settings snapshot by UPDATE of existing settings keys only (nothing is created or removed). Snapshot keys are allowlisted to the keys the cards own (weather.config, documents.ocr_enabled); anything else is refused at record and at apply, and each restored key is audited.

## Settings
`marketplace.approvals`: `request_ttl_days` (30), `alerts` (on), `retention_days` (365), versioned with If-Match; a reason is required.

## Access
Tables have RLS on with no policy; only definer doors reach them. `data_reset_plan()` keeps both tables.
