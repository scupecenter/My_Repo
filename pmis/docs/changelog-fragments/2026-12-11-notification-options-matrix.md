## 2026-12-11: Full notification options matrix and per-channel settings
**Added**
- The policy matrix (Settings > Alerts > Policy) now has eight channels per type (in-app push, email, SMS, WhatsApp, Telegram, web push, webhook, chat); the six new ones are disabled by default (migration 9623, contract 0.15.9623).
- Every row in the matrix carries the record it notifies about and its link (the task link `/tasks/{id}` where the code pins it).
- Full SMTP email settings present but dormant (host, port, TLS, username, write-only password, sender address, certificate verification and a test-message button); and full VAPID settings present but dormant (public key, write-only private key and subject).
- No activation of SMTP, VAPID or JOBS; email stays "configured → sent, not configured → only recorded" and web push stays dormant.
- No second `outbound_channels` table and no migration 1005: the table is built in the open pull request #2819 with migration 4038, and the channels card is in it; and no duplicated MSW handlers for its channels.
- The two missing MSW handlers: `GET /settings/partial-credit` (with its `PUT`) and `GET /dashboard/share-links`.
- No change to permissions, roles, grants or defaults; and no change to the notifications table.
