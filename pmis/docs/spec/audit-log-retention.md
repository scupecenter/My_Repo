# Audit log retention

The engine is the logs core (migration 044). migration 2928_audit_log_retention keeps the ten years and ends the "never purged" stance: after ten years a row is archived before it leaves the live log.

## What it is
The Audit Log is kept 10 years (`logs.retention.audit_log_years`, fixed and not settable, as main's Retention page shows). Nothing about the setting changes: no days value, no new input.

## The purge
The nightly job (`log_purge`) calls `log_purge_audit_log()` beside the other purges. It follows the security-log precedent exactly:

1. The advisory lock of the audit chain; the expired prefix is the chain sequence up to the last row older than 10 years.
2. **Export before purge**: the prefix lands in `audit_log_archive` (the audit_log columns plus `archived_at`) in the same transaction.
3. The prefix is deleted through the keyed exception of the 001 append-only guard (definer only, `pmis.log_purge = audit_log`, rows older than 10 years).
4. `log_chain_heads.purged_through` advances; the chain rows survive, so `log_verify_chain('audit')` resumes verification after the purged point and an archived row still checks against its surviving chain hash.
5. The purge itself rides the log as an `audit_log.purge` row with the counts.

## The archive
`audit_log_archive` is append-only (its own block triggers, no purge exception), RLS on with no policy (no direct path), written only by the purge as the definer, and read by a System Admin through `audit_archive_read` (`GET /audit-log/archive`), which audits every read. No new permission key.

## Exporting the archive (migration 8014_audit_log_retention_export)
`POST /audit-log/archive/exports` streams the archived prefix (optionally filtered by `from` / `to` / `action` / `q`) through the same job engine as the live exports and the Security Log, so it reuses the row cap, the idempotency key, the requester-only download and the 7-day file expiry. It is System Admin only — no permission key: the archive is the purge's own copy, the System Admin already sees it through the reader, and giving the export to a scoped admin would hand out rows outside their scope. Above the cap the export is refused with the exact count, never cut. Start, refusal, completion and every download ride the Audit Log (`audit_archive.export_*`). The web page carries an admin-only **Archive (CSV)** button (labels in EN/AR); no new setting — the feature exists exactly where the retention setting lives.
