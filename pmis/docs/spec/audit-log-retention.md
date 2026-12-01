# Audit log retention

Companion to `docs/spec/bi-feed.md` only in sharing the setting pattern; the engine is the logs core (migration 044). Migration 1844 retires the "never purged, ten years" stance.

## What it is
The Audit Log keeps `logs.retention.audit_log_days`, default and floor 365, settable in Settings > Security > Retention beside the System Log and the security log values, with the same rules: a reason, an ETag version, audited before and after, and reducing any value needs a fresh step-up and raises the mandatory `retention_reduced` alert.

## The purge
The nightly job (`log_purge`) calls `log_purge_audit_log()` beside the other purges. It follows the security-log precedent exactly:

1. The advisory lock of the audit chain; the expired prefix is the chain sequence up to the last row older than the retention.
2. **Export before purge**: the prefix lands in `audit_log_archive` (the audit_log columns plus `archived_at`) in the same transaction.
3. The prefix is deleted through the keyed exception of the 001 append-only guard (definer only, `pmis.log_purge = audit_log`, rows older than 365 days).
4. `log_chain_heads.purged_through` advances; the chain rows survive, so `log_verify_chain('audit')` resumes verification after the purged point and an archived row still checks against its surviving chain hash.
5. The purge itself rides the log as an `audit_log.purge` row with the counts.

## The archive
`audit_log_archive` is append-only (its own block triggers, no purge exception), RLS on with no policy (no direct path), written only by the purge as the definer, and read by a System Admin through `audit_archive_read` (`GET /audit-log/archive`), which audits every read. No new permission key. A file export from the archive rides on top separately.
