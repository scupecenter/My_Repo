# Unified bounce/suppression (03) and connector self-healing (AUTO-01) — 12702

## 03: one suppression list for every outbound channel

Channels: `in_app`, `email`, `sms`, `whatsapp`, `telegram`, `web_push`,
`webhook`, `chat` and admin-defined `custom_*`. One identity per channel
(email address, E.164 number, telegram chat, user id, https endpoint
origin+path or destination id), normalised identically at feedback,
manual entry and send time (`suppression.ts` / `outbound_identity`).

Feedback sources, all recorded once (dedup key) in
`outbound_feedback_events`:

- Signed provider webhook `POST /integrations/feedback/{channel}`
  (HMAC-SHA256 over `<timestamp>.<raw body>`, 5-minute window,
  rate-limited, off until `feedback_enabled` and a sealed secret are set
  in Settings). Shapes: generic, Resend, SendGrid, Mailgun, SES/SNS,
  Twilio status callbacks, Vonage receipts, WhatsApp Cloud statuses,
  Telegram blocked-bot updates. Unknown shapes are refused, never guessed.
- Permanent send answers from the workers themselves (SMTP permanent
  rejection, messenger 400/422, webhook/chat/push 404/410). Credential
  failures (401/403) and rate limits (429) never suppress.
- Manual admin entry with a reason.

Policy (`outbound.suppression` settings, full screen): master switch,
per-channel and per-kind switches, soft-bounce threshold/window, expiry
days, admin notification, mandatory security-mail exemption, feedback
intake switch/rate and the sealed feedback secret. Hard bounce,
complaint, dropped, invalid recipient, blocked, unsubscribed and gone
suppress at once; soft bounce suppresses at the threshold.

Enforcement twice: BEFORE INSERT triggers on `outbound_deliveries`
(status `blocked`) and `mail_outbox` (status `suppressed`) at enqueue,
and the claim-time check in the outbound/mail/push workers. Queued work
to a newly suppressed recipient is stopped immediately. The email-only
list of #4375 (`mail_suppressions`) is kept in continuous two-way sync
with this list by AFTER INSERT/UPDATE/DELETE triggers in both
directions: a suppression or release from the signed mail-bounce
webhook, the mail admin door, the unified feedback door, the release
door or the expiry sweep lands in both lists in the same transaction,
and a delete deactivates the other side. 12702 replays before 99985,
so it creates `mail_suppressions` with the identical definition 99985
declares (that migration then no-ops on the table and applies its
policy, settings and doors unchanged); a last-writer reconcile runs at
install and on every `connector_self_healing` tick, and
`outbound_is_suppressed` reads the mail list too. This list is the
single enforcement point and the #4375 mail-bounce webhook is not
rebuilt or broken; no new settings, permission or audit is added (the
originating door audits, `suppression_sync_reconciled` only when the
reconcile actually moves a row).

Admin: Settings > Integrations (outbound and connections screens) —
counts, settings, manual suppress, release with reason, feedback and
suppression lists (masked identities). `admin.integrations` or
`admin.settings` view/edit; delegable right `integrations.edit`. Every
change is audited (`outbound_suppressed`, `outbound_suppression_released`,
settings saves) and System Admins are alerted in-app (deduped hourly).

## AUTO-01: connector self-healing

The registered `connector_self_healing` job (seeded ON; the
`integrations.self_healing.enabled` switch is the admin lock, tick
interval from settings) runs one bounded pass:

- OAuth: connections whose access token expires inside the lead window
  are refreshed automatically through the framework engine
  (`oauthRefreshAuto`); failures keep the 99994 visible
  record/audit/alert. The connection test also refreshes before use.
- Adaptive backoff: a 429/503 answer carrying a provider
  `Retry-After` defers the delivery by that delay (bounded by
  base/ceiling settings, exponential backoff with deterministic jitter
  as the floor), without burning the attempt
  (`outbound_defer_adaptive`). Without a `Retry-After` the normal
  channel backoff and `max_attempts` apply, so a persistently failing
  recipient still ends dead. The OAuth token call and the
  external-integrations pinned fetch retry 429 the same bounded way; a
  long Retry-After is honoured by not retrying inline.
- Circuit: half-open probe through the one connection test, outcome
  recorded on the 99994 breaker and the connection
  (`intfw_test_record_auto`); manual reset door on the panel.
- DLQ: sweeps through the existing 99994 doors
  (`outbound_deadletter_auto`, `integration_dlq_requeue_due`) plus a
  bounded manual replay with reason and audit.
- Health: per-connector snapshot (`connector_health_events`) from
  circuit/test/DLQ/OAuth state, audit on change, admin alert on
  degraded/down; unified health board (connectors, circuits, channels,
  DLQ) on the panel. Suppression expiry sweep included.

Settings (`integrations.self_healing`, full screen): enabled, OAuth
auto-refresh + lead + per-tick cap, adaptive backoff + base/ceiling,
circuit probe, DLQ auto replay + cap, health alert + threshold, tick
interval. Manual run-now override on the panel.

## Notes

- Migration 12702 replays before 99994, so references to its tables are
  guarded; the health board reports circuits once 99994 is present.
- Tables are guarded + forced RLS; doors are admin or signed-job only,
  reasoned and audited; data-reset KEEP/LOG classification included.
- Contract 0.15.12702 in `contracts/openapi.yaml`.
