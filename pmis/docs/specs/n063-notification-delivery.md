# N-063: notification delivery foundation (WhatsApp, SMS, Telegram, webhook)

Status: spec for review, then built in small draft batches in this PR chain. Decision of 30 Nov 2026 (user decision, relayed): build it complete with all options, ending at activation.

Carrier check (2026-12-04, against main and open PR heads): no migration 1005 exists on main or in any open PR head. Related outbound work: migration 612 on main, kinds extended in #1615 and #1649 (open), chat webhooks in #1812 (open). The delivery foundation described here is not built.

## Goal
Everything needed to send a notification through a messenger channel is built, tested with a mock and switched off. Activation is only Settings: enter the channel key, choose the provider settings, turn the channel on. No new code at activation.

## Reused, nothing duplicated
- Queue, retry and status: the D8 outbound engine (migration 0613): `outbound_destinations`, `outbound_deliveries`, `outbound_claim`, `outbound_mark`, the 30 s worker, the `disable_export` lock, the master switch `integrations.outbound_enabled`.
- Events and register filter: `outbound_event_kinds()` and the `registers` filter of a destination (0860).
- Quiet hours and snooze: `notif_user_quiet(user)` and `notif_kind_mandatory(kind)` (0583). The person the notification is for decides; a mandatory kind is never held.
- Secret: the existing AES-256-GCM helper and key (`encryptSecret`, `TOTP_ENC_KEY`), write-only, never in an audit row or a response.
- Webhook signing and the address checks stay as they are.
- Settings screen: Settings > Alerts > Outbound (`OutboundSettings.tsx`).

## Model
- A channel is one row of `outbound_channels` (key `whatsapp`, `sms`, `telegram`, `mock`): `enabled` (default false), `provider` (the adapter variant), `sender` (the sender number, bot name or account label), `secret_enc` (the provider key), `templates` (jsonb), `max_attempts` (1 to 8, default 3), `backoff_minutes` (default 1, 5, 30), version, audit. Seeded rows are all off, with no secret. `webhook` and `email` are not channels of this table: they keep working as today (a destination plus the master switch).
- A destination (existing table) gets the new kinds `whatsapp`, `sms`, `telegram`, `mock`. Its `target` is the recipient (a number in international form, or a chat id). A destination of such a kind sends only when the master switch is on AND its channel is enabled AND the channel has a key (the mock needs none).
- `outbound_deliveries` gets `channel`, `recipient_id` (the person the notice is for, internal only, never in a payload), `provider_message_id`, `held_since` (set while quiet time holds it) and `next_attempt_at` as today. Statuses stay `queued`, `sent`, `dead`, `blocked`.

## Adapter interface (API)
```ts
interface ProviderAdapter {
  readonly channel: 'whatsapp' | 'sms' | 'telegram' | 'mock';
  validate(cfg: ChannelConfig): string | null;                  // settings errors, shown on save
  send(m: { to: string; text: string; key: string }, cfg: ChannelConfig, secret: string): Promise<{ ok: boolean; id?: string; retry: boolean; error?: string }>;
}
```
- One registry maps a channel key to its adapter. The worker never names a channel.
- `mock` records the message in memory and answers ok (or an error when the target says so), so every path is tested without a network.
- `whatsapp`, `sms`, `telegram` are real adapters over `fetch` (https only, 10 s timeout, no redirects, the host fixed per adapter, the key in a header, never in a log or an error text). They are written and unit-tested against a stubbed `fetch` (request shape, answer mapping, retry or dead). They are not live-tested; nothing calls them while the channel is off.
- Answer mapping: 2xx ok; 429 and 5xx retry; other 4xx dead at once (a wrong key or number is not retried).

## Templates
Text is built from a template per channel: `templates.default` and an override per event kind. Placeholders: `{title}`, `{event}`, `{link}`, `{at}`. Built-in defaults exist; the Settings editor shows them and a preview. No recipient name, no body of the notice. Length is cut to the channel limit (SMS 480, others 1000).

## Quiet time
At claim time a delivery whose `recipient_id` is in quiet time (snooze or the scheduled do-not-disturb) and whose kind is not mandatory stays queued with `held_since` set and no attempt used; it goes out when quiet ends. The person's own settings (0583) are the only source; no new setting.

## Retry and status
Per channel `max_attempts` and `backoff_minutes`. A delivery ends `sent` (with the provider message id), `dead` (attempts used, or a permanent answer) or stays `queued`. Settings shows per channel: queued, held, sent, dead (last 24 h), and the last error text (cut, no secret). A dead delivery is retried by one admin action (`requeue`, reason, audited), not automatically.

## Settings (admin.settings, a reason, audited, If-Match)
- `GET /settings/integrations/channels`: the four rows (no secret, `has_key` only), the built-in templates, counts.
- `PUT /settings/integrations/channels/{key}`: enabled, provider, sender, templates, attempts, backoff, and `secret` (write-only, optional on update). Turning a channel on needs the key (except mock) and a valid config; the answer says what is missing.
- `POST /settings/integrations/channels/{key}/test`: sends one test message to a target through the real queue and adapter path (so the mock proves the path); it refuses while the channel is off.
- `POST /settings/integrations/deliveries/{id}/requeue`.
- Web: a "Channels" card in Settings > Alerts > Outbound, destination form with the new kinds, deliveries list with status and last error.

## Send to the recipient (migration 3814, was 1006; contract 0.15.1008)
Built as described here. Off after deploy.
- The number is `users.phone`, the phone already on the user profile. No new phone field, no new contact data.
- Channels `whatsapp` and `sms` only. The admin switch is `outbound_channels.to_recipient` (default false, set by `admin_set_outbound_to_recipient`, `admin.settings`, reason, audited). A database check refuses it on any other channel.
- Each person can opt out for themselves: `notification_user_prefs.channel_optout` (subset of `whatsapp`, `sms`), set only on the caller's own row by `notif_my_channel_optout_set`, from My Notifications.
- A delivery goes out when the master switch is on, the channel is on with `to_recipient` on, the person is active with a valid international number (`outbound_user_number`), and has not opted out. One delivery per notice and channel; it has no destination row (the person is the destination), so `outbound_deliveries.destination_id` can be empty for these, guarded by a check and a unique index.
- Separate trigger `outbound_on_notification_recipient`; the destination path (0613, 3813) is untouched. Quiet time, retry and status follow the channel rules above.
- The number is read inside the claim door at send time and is never written to a payload, an audit row, a delivery list or an API answer. No permission, role or grant is widened.
- Web: a switch on the channel card in Settings > Alerts > Outbound and the opt-out in My Notifications, EN and AR.

## Not in this work
- A new phone number or messenger id field per person. The channels send to organisation-level destinations (a number or group the owner chooses). The one per-person path is "Send to the recipient" below, which reads the phone already on the user profile and adds no field.
- Delivery receipts from the provider (they need an inbound endpoint).
- Two-way messaging, media, interactive buttons, WhatsApp template-approval management (the owner's provider account holds that).
- Live provider tests; a provider choice stays a Settings value.
- No change to permissions, roles, grants, the master switch default or the webhook behaviour.

## Data and rollout
- Additive migrations (written as 1005 and 1006, renumbered to 3813 channels and 3814 send to the recipient; the quiet-time summary is 3815): the first one adds `outbound_channels` (config, kept by a data reset), new columns on `outbound_deliveries`, widened kind check on `outbound_destinations`, new door functions, patched `outbound_on_notification`, `outbound_claim`, `outbound_mark` (in place). `data_reset_plan()` patched, `pmis_reset_owner` granted, row in `docs/ops/data-reset.md`. Byte-identical mirror in `db/sql`.
- Everything is off after deploy. Activation order for the owner: master switch, channel key and settings, a destination, test message, channel on.

## Batches (draft PRs, each with tests)
1. This spec.
2. Migration 3813 (was 1005), the API adapters, registry, worker changes, Settings doors, API tests (mock path, quiet hold, retry, dead, secret never returned, off by default).
3. Web Channels card, destination kinds, deliveries view, mocks, i18n en and ar, tests.
4. Docs: HANDOVER, ops page, Arabic changelog fragments.
