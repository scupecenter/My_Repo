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
`audit_log_archive` is append-only (its own block triggers, no purge exception), RLS on with no policy (no direct path), written only by the purge as the definer, and read by a System Admin through `audit_archive_read` (`GET /audit-log/archive`), which audits every read. No new permission key.

## Exporting the archive (migration 1845)
`POST /audit-log/archive/exports` streams the archived prefix (optionally filtered by `from` / `to` / `action` / `q`) through the same job engine as the live exports and the Security Log, so it reuses the row cap, the idempotency key, the requester-only download and the 7-day file expiry. It is System Admin only — no permission key: the archive is the purge's own copy, the System Admin already sees it through the reader, and giving the export to a scoped admin would hand out rows outside their scope. Above the cap the export is refused with the exact count, never cut. Start, refusal, completion and every download ride the Audit Log (`audit_archive.export_*`). The web page carries an admin-only **Archive (CSV)** button (labels in EN/AR); no new setting — the feature exists exactly where the retention setting lives.


## Legal hold

`logs.legal_hold` (off by default: `{enabled:false, scope:[audit_log], matter:"", hold_until:null, notify_on_release:true}`) is edited in Settings > Retention (`GET`/`PUT /settings/log-legal-hold`, reason, If-Match, audited `legal_hold_set`/`legal_hold_released`). Enabling needs a matter and a non-empty scope; releasing, narrowing the scope or bringing `hold_until` earlier needs step-up, and a release raises the System Admin alert when `notify_on_release` was on. While active, every purge door in scope deletes nothing, whatever the retention days say: `log_purge_audit_log`, `log_purge_security_log` and `log_purge_system_log` all check `log_legal_hold_active` for their own scope first (migration 1844 redefines the security/system doors with that guard and the same signed `log_purge` job door rule as the audit purge; ownership stays `pmis_identity_owner` / `pmis_definer`). No scope waits for a later merge.
