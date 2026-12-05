# Settings review item 27: retention of the non-security logs in one place

Status: built in this PR (migration 3272, contract 0.15.3272).

## What it does
Settings > Data > Log retention (System Admin only) lists every non-security log with its window and the place it is changed:

| Log | Window | Changed in |
| --- | --- | --- |
| Recycle bin (voided register records) | `recycle_bin.settings` retention_days (default 90, 30 to 730) | Settings > Registers > Recycle bin (existing) |
| Who-viewed log (`record_view` rows) | 10 years with the Audit Log, never purged | read only (not settable by design) |
| Notification inbox (what a push points to) | `notifications.policy` thresholds.retention_days (default 180) | Settings > Alerts > Policy (existing) |
| Mail outbox | `mail.retention_days` (default 30, floor 7) | **here** (new editor, 7 to 365 days) |
| System Log | `logs.retention` system_log_days (default 365) | Security > Retention (read-only here) |
| Browser push | not logged (transient signal, 1-hour TTL; a subscription is dropped after 10 failed sends) | read only |

## Data
Nothing new is stored and no key is added: the screen reads the existing keys. Migration 3272 adds `log_retention_overview()` (System Admin, read) and `admin_set_mail_retention(days, reason, version)` (System Admin, 7 to 365, If-Match, audited `mail_retention_update`), and makes `mail.retention_days` a guarded key (settings_guarded_keys, like the other settings keys). The purge reads are unchanged (`mail_purge`, 0055/0067).

## Not done on purpose
The who-viewed log keeps the audit retention: purging audit rows selectively would break the append-only rule. A push is not logged, so there is nothing to retain; the screen says so. Security > Retention (system, security and audit windows) is untouched: the System Log row is read-only here and links there.
