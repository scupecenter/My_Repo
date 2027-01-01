## 2026-12-11: The central notifications unit and the channel registry
**Added**
- One central notifications unit (`apps/api/src/notifications/`) gathering the scattered pieces under one channel registry: eight channels (in-app push, email, SMS, WhatsApp, Telegram, web push, webhook, chat), all disabled by default.
- The single entry point writes through the single writer `notify()`, so the notification policy (0530) and the personal layer (0583: quiet hours, deferral and mandatory types) apply as before; no transport is rebuilt (email, web push, the outbound engine and the notify-managers door stay as they are).
- No second `outbound_channels` table and no migration 1005: the table is built in open pull request #2819 with migration 4038, and this unit reads its rows once it merges.
- No activation of SMTP, VAPID or JOBS; email stays "configured → sent, not configured → logged only" and web push stays dormant.
- No change to permissions, roles, grants or defaults.
- Extensibility from settings: a custom channel definition (`custom-channel.ts`) that the admin adds entirely from settings with no programming — a catalog key and two titles, an https endpoint, an authentication type (none/bearer/basic/key in a header/HMAC), a sender, a JSON payload template, message templates, event types, attempts and backoff, a write-only sealed key and a test send; disabled by default and entering the type × method matrix as an extra column.
