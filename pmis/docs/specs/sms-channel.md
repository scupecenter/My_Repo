# SMS channel: provider adapter + complete settings

Status: built, off by default, admin-activated. No new N-number: the N-063 spec
(`pmis/docs/specs/n063-notification-delivery.md`) already describes this channel; this spec is the
SMS part of that build, under the descriptive slug `sms-channel.md`.

## Goal

SMS delivery from the app, through a provider the admin chooses, with complete settings present and
dormant. When the admin enters the provider key and the sender and flips the toggle, sending works
immediately — no additional building, no missing field, no credential hardcoded anywhere.

## What already exists (built by others, not duplicated here)

- **#2819** (open, branch `n063/channels-rebuild-restack`, head `95975787`): migration **4038**
  creates `outbound_channels` (one row per channel: `enabled`, `provider`, `sender`, `secret_enc`,
  `templates`, `max_attempts`, `backoff_minutes`, version, audit), the `outbound_deliveries`
  columns, the widened destination kinds (`whatsapp`, `sms`, `telegram`, `mock`), the settings
  doors (`admin_outbound_channels`, `admin_save_outbound_channel`, `admin_outbound_test`,
  `admin_outbound_requeue`), the worker claim/mark (`outbound_claim_channels`,
  `outbound_mark_channel`), a Twilio-only SMS adapter, the generic channels card, and the MSW
  channels handlers. **No migration 1005 is created here**: its content is 4038.
- **#3881** (open, branch `feat/notification-center`, head `13183eb5`): the centralized
  notification module — `channel-registry.ts` with the `ProviderAdapter` interface
  (`validate(cfg)`, `validateSecret(secret)`, `send({to, text, key}, cfg, secret)`), the mock
  adapter, `renderMessage`, `classify`, `postJson`, and `NotificationCenterService`.
- **This PR** adds what neither of those has for SMS: provider selection, the full
  `validate(cfg)` for the whole config, the second provider, the SMS settings card, and the
  migration that unlocks the provider choice in the 4038 table.

## The adapter (`pmis/apps/api/src/notifications/sms.adapter.ts`)

One adapter for the channel; the provider is a setting, not a build choice.

| Provider value | Request | Key shape |
|---|---|---|
| `default` | The account REST API of #2819: `POST https://api.twilio.com/2010-04-01/Accounts/{ACCOUNT}/Messages.json`, Basic `ACCOUNT:TOKEN`, form body `To`, `From`, `Body`. Kept so rows seeded by 4038 keep working. | `ACCOUNT:TOKEN` |
| `twilio` | The same request as `default`, chosen explicitly. | `ACCOUNT:TOKEN` |
| `vonage` | `POST https://rest.nexmo.com/sms/json`, Basic `KEY:SECRET`, JSON body `{ from, to, text }`. | `KEY:SECRET` |

Rules, all in the adapter and covered by `pmis/apps/api/test/sms-channel.test.ts` (stubbed fetch,
no network, no database):

- `validate(cfg)` reports the settings errors shown on save: unknown provider; a sender that is
  neither an international number nor a 3–11 character sender name; a template with an unknown
  placeholder, a bad name, or over 500 characters; `max_attempts` outside 1–8; `backoff_minutes`
  outside 1–8 values of 1–1440 minutes. An empty sender is not an error here — the settings door
  refuses to turn the channel on without one, so a saved-but-off channel may keep it empty.
- `validateSecret(provider, secret)` checks the key shape per provider; the registry-shaped
  `validateSecret(secret)` accepts either shape.
- `send()` answers: 2xx ok (with the provider message id: `sid`, or `message-id`); 429 and 5xx
  retry; other 4xx dead at once. The `vonage` per-message status maps the same way (throttled,
  internal error, quota, connection limit, send failed retry; the rest are dead). A network
  failure retries with only `timeout` or `request failed`. No error text ever holds the key.
- `renderSmsText` builds the text from `templates.default` + a per-event override, placeholders
  `{title}`, `{event}`, `{link}`, `{at}`, built-in default `{title}\n{link}`, relative links
  absolutized, cut to the SMS limit of **480** characters.
- `smsSendable(row)` is the inert check: enabled AND has a key, else false. When false nothing is
  fetched, nothing is sent, no error is raised. `send()` itself also refuses without a key, without
  a sender, or with a recipient that is not an international number — dead at once, no network.
- The host is fixed per provider, https only, 10 s timeout, no redirects, the key in a header.
  No admin-entered host exists, so there is no new SSRF surface.
- The quiet-time hold is **not** decided here: the worker claim (`outbound_claim_channels`, 4038)
  holds a delivery whose person is in quiet time (0583) and the adapter never sees a held
  delivery. No per-person phone data: destinations stay organisation level, as N-063 requires.

`createSmsAdapter(fetchFn?)` returns the registry-shaped adapter; `registerSmsAdapter(registry)`
registers it under the channel key `sms`. Two helpers (`classifySms`, `postSmsJson`) and
`renderSmsText` duplicate the registry's `classify`/`postJson`/`renderMessage` on purpose, so this
file compiles on main before #3881 merges; the merge keeps the registry copy and deletes the
local one (see "Merge steps").

## Migration 9650 (`9650_sms_channel_providers`, contract 0.15.9650)

4038 locks `provider` to `'default'` (or `'custom'` for an admin-defined channel) and its save door
refuses any other provider, so a provider choice needs a migration. 9650 does only that, against
the current 4038 text at #2819 head (custom channels included):

- `ALTER TABLE outbound_channels`: drop `outbound_channels_provider_check`, add the same check
  with `provider IN ('default', 'custom', 'twilio', 'vonage')` (custom kept for admin-defined channels).
- `CREATE OR REPLACE` of `admin_save_outbound_channel`, verbatim except the provider rule: `sms`
  accepts `default`, `twilio` or `vonage`; a `custom_*` channel keeps `custom`; every other channel
  still accepts `default` only. (Verified by diff against the current 4038 body: only the provider
  rule lines differ.)
- No table, no row, no grant, no permission key, no role. The seeded rows keep provider
  `default`. The mirror `pmis/db/sql/9650_sms_channel_providers.sql` is byte-identical to the
  Prisma migration.
- **9650 renumber**: this migration was 9620, which collided with #3883 (Slack, created first,
  keeps 9620) and #3885 (task due reminder, renumbered to 9629); it is now 9650, after 9626/9627 of #2819, and preserves the `custom` provider
  those added. No `9650` migration on main. It applies after 4038: on a database without
  4038 it fails at the `ALTER TABLE`, which is the correct order check, not a silent pass.
- Merge order: **#2819 first, then #3881, then this PR**.

## Settings (`SmsChannelCard`, Settings > Alerts > Outbound)

`pmis/apps/web/src/pages/settings/SmsChannelCard.tsx` + `pmis/apps/web/src/api/sms-channel.ts`,
wired to the #2819 door contract (`GET /settings/integrations/outbound/channels`,
`PUT .../channels/sms` with If-Match version, `POST .../destinations/{id}/test`,
`POST .../deliveries/{id}/requeue`) and rendered by `OutboundSettings.tsx` next to the existing
placeholder section. The placeholder section stays until #2819 merges (its generic channels card
replaces it); the merge keeps both cards. Until #2819 is installed the card shows a dormant notice
and nothing is sent — the channels GET 404s on main, and the card renders only that notice, so no
missing translation is ever shown.

Everything the task requires is present, off by default:

- Provider selection (`default` / `twilio` / `vonage`), sender, write-only secret with clear-key,
  enabled toggle (blocked with a reason while no key or no sender), `max_attempts` (1–8),
  `backoff_minutes` (default 1, 5, 30).
- Templates: default + per-event override, placeholders `{title}`, `{event}`, `{link}`, `{at}`,
  built-in default, live preview cut to 480, per-event list (the same event list as the generic
  channels card of #2819).
- Test: one test message through the real queue and adapter path to an SMS destination; the button
  is disabled while the master switch or the channel is off, and the server door refuses the same
  way (`admin_outbound_test`).
- Per-channel counts: queued, held, sent and dead in the last 24 h, last error cut, no secret.
- Requeue: each dead SMS delivery has a requeue action (reason, audited), never automatic.
- Every save has a reason, an audit row, and If-Match. The secret never appears in a response,
  an audit row, or an error text.
- Translations: new `sms` section in `en.json` and `ar.json` (same keys both sides). The two
  provider labels name the provider — the admin cannot choose otherwise — so `sms.provider_twilio`
  and `sms.provider_vonage` are added to the allowlist of `genericNames.test.ts`, the same
  mechanism as the existing provider label `mailbox.provider_graph`. No other product name appears
  in UI text.

## Tests

- `pmis/apps/api/test/sms-channel.test.ts`: stubbed-fetch unit tests — Twilio request shape
  (URL, Basic auth, form fields), `default` behaving as Twilio, Vonage request shape and
  per-message status mapping, answer mapping (2xx ok; 429/5xx retry; other 4xx dead), network
  failure/timeout retry, `validate()` errors, key shapes, template pick and 480 cut, recipient
  shape, inert when unconfigured (no fetch call), registration under `sms`.
- `pmis/apps/web/src/pages/settings/SmsChannelCard.test.tsx`: MSW handlers stand in for the #2819
  doors — dormant on 404; save of provider/sender/key/templates/retry with a reason and turn-on;
  test refused while off; requeue of a failed delivery with a reason.
- No local test run: no clone and no `node_modules` in this environment; CI runs the tests.
  No live send: the adapters are unit-tested against a stubbed fetch only.

## Links / relations / triggers / input / output

| Notification type / event | Links / relations | Trigger | Input | Output |
|---|---|---|---|---|
| `task_assigned`, `task_rejected`, `reassigned`, `assignment_request`, `followed_change` | `task_instances` (task, ball holder), `notifications` (deep link `/tasks/{id}`) | hourly policy step (0530) / assignment write | task record + holder + title/link | SMS to the organisation number of the listening destination |
| `approval_due` | waiting item, `notifications` | hourly policy step | waiting item + holders | SMS to the destination number |
| `sla_escalation` and the `sla_*` kinds | `task_instances` + `sla_rules` | hourly + daily job | overdue task + escalation role | SMS to the destination number |
| `expiry_radar` | register rows (permit, lease, billing, equipment) | daily job | expiring record + Matrix holders | SMS to the destination number |
| `record_created`, `record_status_changed`, `record_approved`, `record_deleted`, `record_rejected`, `record_cancelled` | register row + `notifications` | record write (outbound trigger 0613) | record + register key + link | SMS to the destination number |
| `due_date`, `alert_rule`, `snag_raised`, `snag_closed`, `risk_raised`, `risk_changed`, `absence_alert`, `import_batch`, `site_draft_*` | snags, issues, risks, meeting actions, document slots, drafts | hourly policy step / record write | due record + owner | SMS to the destination number |
| `test` | `outbound_destinations` (kind `sms`), `outbound_deliveries` | admin test action (`POST .../destinations/{id}/test`) | destination + reason | one SMS to the destination number |

In every row the **input** is the notification record (event, title, link, time) and the
**output** is one SMS to the recipient number of the `sms` destination that listens to the event,
through the provider endpoint of the chosen provider (`api.twilio.com` or `rest.nexmo.com`).
The **trigger** is the notification write itself (policy step, job tick, or record write) feeding
the outbound engine (0613/4038); the channel sends only when the master switch is on AND the SMS
channel is enabled AND the channel has a key, and only to destinations of kind `sms`.

## Merge steps (after #2819, then #3881)

1. Rebase this PR; re-check migration 9650 against the merged 4038 text (the save-door body must
   still match except the provider rule, custom included) and re-verify 9650 is free.
2. Delete the local `classifySms`/`postSmsJson`/`renderSmsText` copies in `sms.adapter.ts` and use
   the registry's `classify`/`postJson`/`renderMessage`; delete the local `SmsProviderAdapter` /
   `SmsSendInput` / `SmsSendResult` types and import them from `channel-registry.ts`.
3. In the notification module setup, call `registerSmsAdapter(channelRegistry)` once at startup.
4. In #2819's `integrations/channels.ts`, replace the Twilio-only `smsAdapter` with
   `createSmsAdapter` from this PR (same request shape for `default`/`twilio`, plus `vonage`).
5. In #2819's `outbound.service.ts`: `sendOne` passes the full channel config
   (`{ provider, sender, templates, max_attempts, backoff_minutes }`) instead of `{ sender }`
   only; `saveChannel` calls `validateSmsConfig` for `sms` in addition to the key-shape check.
6. In #2819's `outbound.schema.ts`: `provider` becomes `z.enum(["default", "twilio", "vonage", "custom"])` with the per-channel rule (sms: default/twilio/vonage; custom_*: custom; others: default)
   (the database door stays the authority).
7. In `OutboundSettings.tsx`: delete the placeholder channels section (the generic channels card
   of #2819 replaces it) and keep both the generic card and `SmsChannelCard`.
8. Resolve the `HANDOVER.md` append (both #3881 and this PR append at the end; keep both rows).

## Not in this work

- WhatsApp / Telegram adapters (separate workers; #2819's generic adapter and card cover their rows).
- No per-person phone data (N-063 excludes it): destinations stay organisation level.
- Delivery receipts (need an inbound endpoint), two-way messaging, media, template-approval
  management (the owner's provider account holds that).
- Live provider tests; a provider choice stays a Settings value.
- No SMTP, VAPID or JOBS activation. No deploy, no destructive change, no force push.
