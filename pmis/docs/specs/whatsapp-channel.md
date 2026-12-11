# WhatsApp channel: provider adapter + complete settings

Status: built in this PR, stacked on open PR #2819 (the `outbound_channels` table,
migration 4038, and the settings doors) and open PR #3881 (the central channel
registry). Merge order: #2819 first, then #3881, then this PR. No new N-number: the
N-numbers of the original scoping are taken (N-064 is email-in on main, N-065 is SSO,
N-066 a dashboard feature, N-068 collapsible groups, N-069 the skip-to-content link),
so this spec carries a descriptive slug.

## Goal

Everything needed to send a notification through WhatsApp is built, tested against a
stubbed fetch, and switched off. Activation is only Settings: the admin enters the
channel key and settings, adds a destination, sends a test message, then turns the
channel on. No new code at activation. No credentials are hardcoded: every value is
entered by the admin. Nothing is sent while the channel is off.

## What already exists (not rebuilt here)

- **The table and the doors (#2819, migration 4038):** `outbound_channels` (one row
  per channel: `enabled` default false, `provider`, `sender`, `secret_enc`,
  `templates`, `max_attempts`, `backoff_minutes`, version, audit), the widened
  destination kinds (`whatsapp`, `sms`, `telegram`, `mock`), the queue worker
  (`outbound_claim_channels` / `outbound_mark_channel`), the quiet hold, retry and
  dead, and the doors `GET /settings/integrations/outbound/channels`,
  `PUT .../channels/{key}`, `POST .../destinations/{id}/test`,
  `POST .../deliveries/{id}/requeue`. The key is encrypted with the existing
  AES-256-GCM helper (`TOTP_ENC_KEY`), write-only, never returned (`has_key` only)
  and never in an audit row. **No migration 1005 and no second
  `outbound_channels` table: the number 1005 of the N-063 spec was renumbered to
  4038 in #2819.**
- **The registry (#3881):** `channel-registry.ts` (eight channels, all OFF by
  default; the N-063 `ProviderAdapter` interface; the mock adapter; the
  notification centre service; the web client for the doors). The worker never
  names a channel: it asks the registry for the adapter of the delivery's channel.
- **The generic channels card (#2819):** `OutboundChannelsCard.tsx` edits every
  channel through the same dialog. This PR adds the dedicated WhatsApp panel
  beside it, with the WhatsApp-only settings (below).

## What this PR adds

- **`pmis/apps/api/src/notifications/whatsapp.adapter.ts`** — `WhatsappAdapter`,
  the registry-shaped adapter (channel `whatsapp`, `maxText` 1000):
  `validate(cfg)` (the settings errors shown on save), `validateSecret`
  (an access token of 16 to 400 characters), `send({to, text, key}, cfg, secret)`
  through the WhatsApp Business Cloud API (`https://graph.facebook.com/v20.0/{sender}/messages`,
  `messaging_product: whatsapp`, plain text). The same core is exposed as the
  factory `whatsappAdapter(fetchFn)` in the shape of #2819's engine, so the merge
  keeps one adapter set. `registerWhatsappAdapter(registry)` plugs it into the
  central registry under the key `whatsapp`. `renderWhatsappMessage` (event
  template, else default, else built-in; placeholders `{title}`, `{event}`,
  `{link}`, `{at}`; relative links absolutized; cut to 1000),
  `recipientOkWhatsapp` (a number in international form), and the inert gate
  `shouldSendWhatsapp` (master switch on AND channel enabled AND channel has a
  key; anything else sends nothing and reports no error).
- **`pmis/apps/api/src/notifications/whatsapp-channel.ts`** — the complete
  channel settings: `whatsappChannelDefaults()` (off, no key, provider
  `whatsapp-business-cloud`, sender empty, `to_recipient` false, templates
  `{default: "{title}\n{link}"}`, `max_attempts` 3, `backoff_minutes` [1, 5, 30]),
  the provider catalogue (one real provider; a second provider is a new adapter,
  not a setting), the per-event built-in templates (`approval_due`,
  `sla_escalation`, `expiry_radar`, `due_date`), `validateWhatsappChannelSettings`
  (the field errors of a save, mirroring the door), and `whatsappTemplatePreview`.
- **`pmis/apps/web/src/api/whatsapp-channel.ts`** — the web client for the row,
  the save (If-Match from the row version), the channel test, the requeue, the
  WhatsApp deliveries, the preview and the template check.
- **`pmis/apps/web/src/pages/settings/WhatsappChannelSettings.tsx`** — the
  dedicated panel in Settings > Alerts > Outbound, mounted in
  `OutboundSettings.tsx`: state (on/off, key saved/missing), per-channel counts
  (queued, held, sent and dead in the last 24 hours), last error (cut, no secret),
  the edit dialog (toggle, provider selection, sender, write-only key with
  remove, `to_recipient`, attempts, backoff, templates default + per-event
  override with live preview), the test dialog (a target number; one test message
  through the real queue and adapter; refused while the channel is off), and the
  failed deliveries with a requeue action each. UI text stays generic (AH-32):
  the channel is shown as the number-based messaging app.
- **`pmis/apps/api/test/whatsapp-adapter.test.ts`** — unit tests against a stubbed
  fetch (request shape, answer mapping, retry or dead, quiet hold by the gate,
  template cut) plus the settings validation and the registry plug.
  `pmis/apps/web/src/api/whatsapp-channel.test.ts` covers the preview and the
  template check.
- i18n `whatsapp.*` (EN + AR), the changelog fragment, and the HANDOVER row.

## Provider and answer mapping

- Provider: WhatsApp Business Cloud API, host `graph.facebook.com`, API `v20.0`.
  The sender is the phone number id of the account (digits, 5 to 30). The key is
  the access token, sent as a `Bearer` header, never in a log or an error text.
- Request: one POST over fetch, https only, no redirects (`redirect: "manual"`),
  10 s timeout (`AbortSignal.timeout`). A transport failure (timeout, network)
  is retried and says only `timeout` / `request failed`. An `https only` refusal
  is a config error and is not retried.
- Answer mapping (N-063): 2xx ok (the provider message id is kept as
  `provider_message_id`); 429 and 5xx retry; other 4xx dead at once (a wrong key
  or number is not retried). **Divergence, to settle at merge:** the registry of
  #3881 and the engine of #2819 also treat 408 as retry; this adapter follows
  N-063 verbatim and maps 408 dead. The merge must pick one mapping and use it
  in both places; the tests of this PR assert the N-063 mapping.
- The adapter is not live-tested. Nothing calls it while the channel is off. A
  business-started message outside the 24 hour window needs an approved template
  of the owner's account; this adapter sends plain text.

## Settings (admin.settings, a reason, audited, If-Match)

`GET /settings/integrations/outbound/channels` returns the four rows (no secret,
`has_key` only), the built-in templates and the counts. `PUT
.../channels/whatsapp` takes `enabled`, `provider`, `sender`, `templates`,
`max_attempts`, `backoff_minutes`, `to_recipient`, and `secret` (write-only,
optional on update, kept when absent, removed with `clear_key`). Turning the
channel on needs the key and the sender; the answer says what is missing.
Templates: keys are `default` or a notification kind, values 1 to 500 characters,
only `{title}`, `{event}`, `{link}` and `{at}`; the rendered text is cut to 1000.
Per-channel counts (queued, held, sent, dead last 24 h) and the last error (cut,
no secret) come from the row. A dead delivery is retried by one admin action
(`POST .../deliveries/{id}/requeue`, reason, audited), never automatically.

## Test endpoint

`POST /settings/integrations/channels/whatsapp/test` (merge step M-1 below)
sends one test message to a target number through the real queue and adapter
path; it refuses while the channel is off (the master switch or the channel).
The panel's test dialog takes the target number and the reason.

## Merge steps (applied when this PR lands after #2819 and #3881)

- **M-1, channel test door.** The door of #2819 tests a destination
  (`admin_outbound_test`); the channel test resolves the destination by channel
  and target, then calls the same function, so no new database function and no
  migration are needed:
  - `outbound.controller.ts`: `POST channels/:key/test` → `svc.testChannel(auth, key, body)`.
  - `outbound.service.ts`: `testChannel` parses the key (`whatsapp`), the target
    (`recipientOk`) and the reason, finds the active, unarchived destination of
    kind `whatsapp` with that target (422 when there is none), then returns
    `admin_outbound_test(destination, reason)` — which refuses while the master
    switch or the channel is off. The web client of this PR already calls this
    door.
- **M-2, named provider value.** #2819 stores `provider` as the literal
  `default` (table CHECK `provider IN ('default')` and the same check in
  `admin_save_outbound_channel` and `outboundChannelSchema`). Accept the named
  value for WhatsApp: CHECK `provider IN ('default', 'whatsapp-business-cloud')`,
  the function check `coalesce(p_provider, 'default') IN ('default',
  'whatsapp-business-cloud')`, and `provider: z.enum(["default",
  "whatsapp-business-cloud"])` in the schema. The engine picks the adapter by
  channel, so storing the named value changes no send path.
- **M-3, registry wiring and save validation.** Register the adapter once at
  module setup (`registerWhatsappAdapter(channelRegistry)` in the notification
  module, next to the mock), and have `saveChannel` call
  `validateWhatsappChannelSettings` (or `new WhatsappAdapter().validate(cfg)`)
  before the database check, so the door and the adapter never disagree. Unify
  the `ChannelConfig` / `ProviderAdapter` / `renderMessage` imports with
  `channel-registry.ts`, and keep one adapter set: #2819's
  `whatsappAdapter(fetchFn)` delegates to `WhatsappAdapter`, and one `classify`
  mapping is used in both places (see the 408 note above).
- **Rebase points (trivial):** `OutboundSettings.tsx` (this PR mounts the panel
  after the channels section, which #2819 replaces with the generic card — keep
  both), `HANDOVER.md` (append at end), `en.json` / `ar.json` (a new top-level
  `whatsapp` object; #2819 edits the `outbound` object).

## Links / relations / triggers / input / output

| Notification type / event | Links / relations | Trigger | Input | Output |
|---|---|---|---|---|
| `approval_due` | waiting item, `notifications` (deep link to the waiting item) | hourly policy step (0530) | waiting item + holders | WhatsApp text to the organisation number/group of the WhatsApp destination |
| `sla_escalation` | `task_instances` + `sla_rules` | hourly + daily job (1097) | overdue task + escalation role | WhatsApp text to the destination |
| `task_assigned`, `task_rejected`, `reassigned`, `assignment_request`, `followed_change` | `task_instances` (task, ball holder), `notifications` (`/tasks/{id}`) | the task event, via the one writer `notify()` (1097) | task record + holder | WhatsApp text to the destination |
| `site_draft_assigned`, `site_draft_approved`, `site_draft_returned` | site draft, `notifications` | the site-draft event | site draft + assignee/approver | WhatsApp text to the destination |
| `absence_alert`, `import_batch` | absence / import batch, `notifications` | the job / import event | the record + owner | WhatsApp text to the destination |
| `record_created`, `record_status_changed`, `record_approved`, `record_deleted` | register row (`register_key`), `notifications` | the record event (registers filter 0860) | register key + record id + link | WhatsApp text to the destination |
| `due_date`, `expiry_radar` | register rows (permit, lease, billing, equipment) | hourly policy step / daily job | expiring record + Matrix holders | WhatsApp text to the destination |
| `test` | a WhatsApp destination | admin action in the panel (test dialog) | target number + reason | one WhatsApp test message through the real queue and adapter |

In every row the provider endpoint is
`https://graph.facebook.com/v20.0/{sender}/messages` (the sender id is the phone
number id of the account); the recipient is the destination target, a number in
international form (or a group the owner chose). The message carries the title and
the link only — no recipient name, no body of the notice. Quiet time holds a
delivery (`held_since`, no attempt used); mandatory kinds are never held (0583).

## Not in this work

- A phone number or messenger id per person, and per-person opt-in (N-063
  excludes it; destinations are organisation level). `to_recipient` stays off
  unless the owner enables it.
- Delivery receipts from the provider (they need an inbound endpoint).
- Two-way messaging, media, interactive buttons, template-approval management
  (the owner's provider account holds that).
- Live provider tests; no SMTP, VAPID or JOBS activation; no deploy; no
  destructive change; no permission, role, grant or master-switch default change.

## Data and rollout

- No migration in this PR. The table is migration 4038 of #2819; 9620 / 9621 were
  verified free on main and in open PRs and are unused. The seed rows are all
  off with no key; the data reset keeps them.
- Everything is off after deploy. Activation order for the owner: master switch,
  channel key and settings, a destination, a test message, then the channel on.
- Tests: `pmis/apps/api/test/whatsapp-adapter.test.ts` (stubbed fetch, no
  database) and `pmis/apps/web/src/api/whatsapp-channel.test.ts` (pure). No local
  test run was possible here (no clone, no `node_modules`); CI runs them.
