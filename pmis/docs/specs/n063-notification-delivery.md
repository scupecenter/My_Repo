# N-063: notification delivery foundation (WhatsApp, SMS, Telegram, webhook)

Status: spec for review, then built in small draft batches in this PR chain. Scope as assigned on 1 Dec 2026: the full foundation with all options, ending at activation.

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
  validateSecret(secret: string): string | null;               // key shape, checked when it is saved
  send(m: { to: string; text: string; key: string }, cfg: { sender: string }, secret: string): Promise<{ ok: boolean; id?: string; retry: boolean; error?: string }>;
}
```
- One registry maps a channel key to its adapter. The worker never names a channel.
- `mock` records the message in memory and answers ok (or an error when the target says so), so every path is tested without a network.
- `whatsapp`, `sms`, `telegram` are real adapters over `fetch` (https only, 10 s timeout, no redirects, the host fixed per adapter, the key in a header, never in a log or an error text). They are written and unit-tested against a stubbed `fetch` (request shape, answer mapping, retry or dead). They are not live-tested; nothing calls them while the channel is off.
- Answer mapping: 2xx ok; 408, 429 and 5xx retry; other 4xx dead at once (a wrong key or number is not retried).

## Templates
Text is built from a template per channel: `templates.default` and an override per event kind. Placeholders: `{title}`, `{event}`, `{link}`, `{at}`. Built-in defaults exist; the Settings editor shows them and a preview. No recipient name, no body of the notice. Length is cut to the channel limit (SMS 480, others 1000).

## Quiet time
At claim time a delivery whose `recipient_id` is in quiet time (snooze or the scheduled do-not-disturb) and whose kind is not mandatory stays queued with `held_since` set and no attempt used; it goes out when quiet ends. The person's own settings (0583) are the only source; no new setting.

## Retry and status
Per channel `max_attempts` and `backoff_minutes`. A delivery ends `sent` (with the provider message id), `dead` (attempts used, or a permanent answer) or stays `queued`. Settings shows per channel: queued, held, sent, dead (last 24 h), and the last error text (cut, no secret). A dead delivery is retried by one admin action (`requeue`, reason, audited), not automatically.

## Settings (admin.settings, a reason, audited, If-Match)
- `GET /settings/integrations/outbound/channels`: the four rows (no secret, `has_key` only), the built-in templates, counts.
- `PUT /settings/integrations/outbound/channels/{key}`: enabled, provider, sender, templates, attempts, backoff, and `secret` (write-only, optional on update). Turning a channel on needs the key (except mock) and a valid config; the answer says what is missing.
- `POST /settings/integrations/outbound/destinations/{id}/test`: sends one test message to a destination through the real queue and adapter path (so the mock proves the path); it refuses while the channel is off.
- `POST /settings/integrations/outbound/deliveries/{id}/requeue`.
- Web: a "Channels" card in Settings > Alerts > Outbound, destination form with the new kinds, deliveries list with status and last error.

## Not in this work
- A new phone number or messenger id field per person. The channels send to organisation-level destinations (a number or group the owner chooses). The one per-person path is "Send to the recipient" below (migration 4039), which reads the phone already on the user profile and adds no field.
- Delivery receipts from the provider (they need an inbound endpoint).
- Two-way messaging, media, interactive buttons, WhatsApp template-approval management (the owner's provider account holds that).
- Live provider tests; a provider choice stays a Settings value.
- No change to permissions, roles, grants, the master switch default or the webhook behaviour.

## Data and rollout
- One additive migration (4038): `outbound_channels` (config, kept by a data reset), new columns on `outbound_deliveries`, widened kind check on `outbound_destinations`, new door functions, patched `outbound_on_notification`, `outbound_claim`, `outbound_mark` (in place). `data_reset_plan()` patched, `pmis_reset_owner` granted, row in `docs/ops/data-reset.md`. Byte-identical mirror in `db/sql`.
- Everything is off after deploy. Activation order for the owner: master switch, channel key and settings, a destination, test message, channel on.

## Batches (draft PRs, each with tests)
1. This spec.
2. Migration 4038, the API adapters, registry, worker changes, Settings doors, API tests (mock path, quiet hold, retry, dead, secret never returned, off by default).
3. Web Channels card, destination kinds, deliveries view, mocks, i18n en and ar, tests.
4. Docs: HANDOVER, ops page, Arabic changelog fragments.

## Send to the recipient (per-person numbers), scope as assigned on 1 Dec 2026 12:59
- Number: the phone already on the user profile (`users.phone`). No new phone field, no new screen for it, no change to who may see or edit it.
- Admin switch per channel (whatsapp, sms): `to_recipient`, off by default. It lives on `outbound_channels` (column `to_recipient boolean NOT NULL DEFAULT false`). Telegram and mock have no per-person number and ignore it.
- Per-person opt-out in My Notifications: `notification_user_prefs.channel_optout text[] NOT NULL DEFAULT '{}'` (values `whatsapp`, `sms`). Written by the person for themselves through the existing personal-settings door, no one else can set it.
- Queue: when the channel is on and `to_recipient` is on, one delivery per notice and person is queued for the recipient of the notice (destination kinds `whatsapp` and `sms` with no target, or a built-in recipient route). A person with no phone, an invalid number, or an opt-out gets none. Quiet time, snooze, templates, retry and dead follow the same rules as the destination path.
- The number is read inside the database door at send time and is never put in the payload, the audit row, the list of deliveries or any API answer.
- Migration 4039 (additive only), contract 0.15.4039, tests for: off by default, opt-out, no phone, quiet time, number absent from every answer.
- Order: spec (this section), migration and API with tests, then My Notifications opt-out and the Settings switch (batch 3).

## Status of batch 3 (web), built 4 Dec 2026
- Settings > Alerts > Outbound: the Channels card (one row per channel with on or off, key saved or missing, queued, held, sent and failed in 24 h, the last error), the setup dialog (switch, sender, write-only key with remove, send-to-recipient for whatsapp and sms, attempts 1 to 8, backoff, default text and one text per kind, preview cut to the channel limit), destination form with all six kinds, a Send a test action per channel destination, the delivery log with channel, held state, last error and a Try again action for dead rows (reason, audited).
- Profile > My notifications: the "My phone" opt-out for WhatsApp and SMS, shown only when the organisation sends to the recipient on that channel; saved with the person's own preferences.
- Mocks, i18n (en and ar) and tests cover all of it. No new permission, role, table or endpoint beyond batches 2 and 3 above.

## Reconciliation note (2026-12-05, migration 9668)

Main's migration 5066 (N-094, the chat destination) landed after this spec: it re-created the destination kind CHECK and `admin_save_outbound_destination` with (webhook, email, chat) only, which numerically runs after 4038 and so dropped the messenger channel kinds again. Migration 9668 (`9668_notification_channel_kinds_after_chat`, byte-identical mirror `db/sql/9668_notification_channel_kinds_after_chat.sql`) restores the union (webhook, email, chat, whatsapp, sms, telegram, mock) in both places: the kind CHECK is re-added, and the save door is patched in place from the stored 5066 text with the same asserted, idempotent replaces as 4038 (the channel target rules ride on the email line). The 5066 extras stay as they are: the chat events CHECK (approval_due and sla_escalation only), the secret rule (webhook and chat), the masked chat target, and `outbound_claim` returning the kind; channel kinds keep their own door `outbound_claim_channels`. No table, RLS, role, permission key or grant changes; the function keeps its owner and grants.


## Engine ownership

The channel rows, recipient opt-out, delivery log and worker doors in this carrier are the channel
store of the central notifications unit, read through its registry and governed by the type x method
matrix, personal preferences and the one quiet test (`notif_user_quiet`). No module keeps a second
channel, opt-in, preference or delivery store, and every notice enters through `notify_emit` /
`notify()`. Notifications are a separate central unit, not part of Connect.


## Personal choice for every channel (2026-12-12, migration 9651, contract 0.15.9651)

The per-type personal choice (0583, bell and e-mail only) now covers every channel: in_app, email,
sms, whatsapp, telegram, web_push, webhook, chat and every admin-defined custom_* channel, stored
in the same `notification_user_prefs.types` object (no second store). Profile > Notifications shows
one column per channel (custom columns carry the administrator's ar/en labels from the definition);
the administrator still only chooses, activates and adds data in settings, the person chooses for
themselves. A mandatory type is locked on every channel and never stored; quiet hours, snooze and
digest are unchanged; the whole-channel phone opt-out (4039) still applies on top.

Enforcement where delivery is to the person: the bell/e-mail gate (0583, already generic per channel
key), WhatsApp/SMS to the recipient at enqueue and again at claim, and web push in `push_due`, all
through the one test `notif_personal_channel_on`. Telegram, webhook, chat and custom_* are
organisation destinations governed by the admin matrix; a personal value for them is stored and
shown but never blocks an organisation destination. The claim door again claims recipient rows
(`destination_id IS NULL`), which the 9627 claim lost, keeping the custom definition column.
Tests: `apps/api/test/notification-personal-channels.test.ts`, web personal test (all columns,
mandatory locked, WhatsApp choice saved and read back).

## Quiet summary, channel digest, escalation channels (2026-12-12, migration 9652, contract 0.15.9652)

One store only: `outbound_channels` (4038), the to-recipient switch and opt-out (4039) and the
personal per-type choice (9651). Migration 9652 adds no table and no second preference store.

- Setting `notifications.quiet_summary` (System Admin, reason, If-Match, audited):
  `quiet_summary` and `channel_digest`, both **off by default**, plus `channel_digest_hour`,
  `channel_digest_weekday` and `channel_digest_channels` (defaults: policy digest hour, Monday,
  whatsapp+sms). Settings > Alerts card with full settings.
- Quiet-time summary: when quiet time ends, 2 or more held own-number deliveries become one
  in-app `quiet_summary` notice (count by type, bell link) also sent to the person's own channels
  under the same checks; a person with no channel gets the same summary for 2 or more unread
  bell notices that arrived in quiet time. Mandatory kinds are never held, counted or merged;
  shared destinations and originals are untouched. The hourly `notif_quiet_tick` rides the
  notification-policy job; skipped while the policy is off.
- Channel digest: daily/weekly digest notices also go to the person's own channels once, at the
  personal digest hour and weekly weekday (Profile > Notifications; null = organisation policy,
  else the admin hour/weekday), honouring the admin channel list for own-number channels, the
  opt-out (now whatsapp, sms, telegram, web_push) and the 9651 personal choice.
- Escalation steps (1008) gain per-step `channels`, `method` (`in_app_only` default, or
  `in_app_and_channels` for an own-number copy), `respect_quiet_hours` (default false) and
  `quiet_hours_action` (`defer` default: wait until quiet hours end, mandatory kinds never wait;
  `in_app_only`: bell only). Existing steps behave exactly as before; empty steps = off.

## Channel-failure feed to escalation

When a channel delivery ends `dead`, `outbound_mark_channel` calls
`outbound_channel_failure_escalate`. Off by default
(`notifications.channel_failure` = `{enabled:false, escalate_after_dead:1,
notify_system_admins:true, automation_event:true}`, edited in Settings > Alerts > Channel-failure escalation, `GET`/`PUT /admin/notification-channel-failure`, audited with a reason and `If-Match`, migration 9652): once the
dead count for the channel in 24 hours reaches `escalate_after_dead`, the failure is fed to
escalation as an automation `engine_event` {source: `notifications`, event: `channel_failed`}
(through `automation_emit_event` when the automation carrier is installed; rules start off) and/or
one deduped in-app escalation notice to the System Admins. Channel, delivery id and error only,
never the recipient or the message; a failing feed never fails the worker mark.

