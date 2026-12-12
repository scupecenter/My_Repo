# 2026-12-11 — SMS channel: provider adapter + complete settings (contract 0.15.9620)

SMS delivery from the app is ready to switch on: a provider adapter for the `sms` channel
(`apps/api/src/notifications/sms.adapter.ts`) with a provider choice (`default`, `twilio`,
`vonage`), full settings validation, message templates cut to 480 characters, and a complete
settings card (Settings > Alerts > Outbound) with provider, sender, write-only key, templates
with preview, attempts and backoff, a test message, per-channel counts and requeue. Everything is
off by default; sending works as soon as the admin enters the key and sender and turns the channel
on. Migration 9620 widens the provider of `outbound_channels` (4038) to the SMS providers.
Builds on #2819 (migration 4038) and #3881 (channel registry); merge order #2819, #3881, then
this PR. No SMTP, VAPID or JOBS activation. Spec `docs/specs/sms-channel.md`.
