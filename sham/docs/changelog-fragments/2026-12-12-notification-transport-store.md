# Notification transport store and catalogue completion (migration 11987)

- SMTP and VAPID settings are entered in Settings and kept in the sealed dormant store (secret write-only, OFF by default); saving never activates SMTP, VAPID or JOBS.
- The options matrix gains rows for expiry_radar, daily_digest, weekly_digest and approval_digest, every extra channel off by default.
