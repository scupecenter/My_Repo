# The centralized notification module (N-063 follow-up)

Status: built. The notifications of the system live in one separate central unit
(`pmis/apps/api/src/notifications/`) with one channel registry; it is not part of Connect, and Connect
stays a channel, not the owner.

## Why

Notifications were scattered: the outbound engine under `integrations/outbound`, mail under `mail/`, web push under `push/`,
the manual "notify admins" door under `me/`, the scheduler ticks under `jobs/`, and the engine itself in SQL (policy 0530,
personal layer 0583, pipeline 1097). Every feature that emits a notice had to know where delivery lives. The pattern of
Slack, Teams and Jira is one centralized notification service: features emit events, the service applies policy and fans
out to channels. This module is that service for this system.

## What it is

- **One intake.** `NotificationCenterService.emit()` writes through the one writer `notify()` (1097). The database triggers
  govern every notice exactly as before: the policy gate (0530: switch, channels matrix, rate cap, columns, retention),
  the personal layer (0583: quiet hours, snooze, mandatory kinds), the mail trigger (0055) and the outbound trigger (0613).
  Nothing is re-implemented in the API.
- **One channel registry.** `channel-registry.ts` holds the eight channels (in-app push, email, SMS, WhatsApp, Telegram,
  web push, webhook, chat), all OFF by default, each with its settings route. The messenger channels send through the
  N-063 provider adapter interface (`ProviderAdapter`: `validate(cfg)`, `send({to, text, key}, cfg, secret)`). One registry
  maps a channel key to its adapter; the worker never names a channel. The mock adapter records in memory and answers ok
  (or a temporary/permanent error when the target says so), so every path is tested without a network.
- **One routing decision.** `channelsFor(type)` reads the stored policy matrix with the catalogue defaults (the five channels
  the matrix did not know before default to off). `readiness()` reports whether each channel can actually send right now
  (SMTP configured, VAPID configured, the channel row enabled with a key, the master switch with a destination).
  `route(type)` is the delivery plan: the channels the policy chooses AND that can send, plus the blocked ones with reasons.
- **The transports stay where they are.** Mail (0055), web push (0256), the outbound engine and worker (0613) and the
  notify-admins door (0143) keep working as today; the center wires them (it reads their state and calls the one writer)
  and does not delete or restructure them.

## What it is not

- **Not a second `outbound_channels` table.** Migration 1005 of the N-063 spec was renumbered in the open work: open PR
  #2819 builds the table as migration 4038 (with the doors, the worker doors, the adapters and the Channels card). This
  module creates no migration 1005 and no second table. Until #2819 merges, the messenger channels report "not installed"
  in `readiness()`; after it merges they read their rows. The adapter shape here matches #2819's `channels.ts` (same
  `classify`, same `renderMessage`, same mock behaviour); the merge keeps one adapter set.
- **Not an activation.** No SMTP, VAPID or JOBS activation. Email stays "configured → sends; not configured → logged";
  web push stays dormant until its keys exist. Every channel is OFF by default and admin-activated.
- **Not Connect.** Connect is person-to-person messaging. A notification may also appear as a chat message when a `chat`
  destination listens to its kind (the outbound engine already does that); Connect owns no notification logic.

## Settings doors (N-063 contract)

The doors themselves (`GET /settings/integrations/outbound/channels`, `PUT .../channels/{key}`,
`POST .../destinations/{id}/test`, `POST .../deliveries/{id}/requeue`) are built by open PR #2819 with the database doors
of migration 4038. This PR adds the web client for them (`apps/web/src/api/channels.ts`) and the MSW handlers the web
tests use. The admin flow after #2819 merges: master switch, channel key and settings, a destination, a test message,
then the channel on.

## Links, relations, triggers, input, output

| Type | Links / relations | Trigger | Input | Output |
|---|---|---|---|---|
| `task_due`, `task_overdue` (worker 4) | `task_instances` (task, due date, ball holder), `notifications` (the notice, deep link `/tasks/{id}`) | hourly policy step, lead window / past due | task record + due date + assignee | notice to the assignee via the chosen channels |
| `approval_due` | `task_instances` / `register_records` (waiting level), `notifications` | hourly policy step | waiting item + holders | notice to holders → Team Leads → System Admins |
| `idle_task_alert` | `task_instances` (idle working days), `notifications` | hourly policy step | idle task + Team Leads | notice to Team Leads |
| `sla_escalation` | `task_instances` + `sla_rules`, `notifications` | hourly + daily job | overdue task + escalation role | notice to the escalation role |
| `expiry_radar` | register rows (permit, lease, billing, equipment), `notifications` | daily job | expiring record + Matrix holders | notice to Matrix holders / responsible |
| `notify_admins` | `users` (System Admins), `notifications` + mail | `POST /me/notify-admins` | signed-in user + message | notice + mail to System Admins |
| `digest_daily`, `digest_weekly`, `approval_digest` | `notifications` (digest of pending items) | daily job at the policy hour | pending items per person | digest notice |
| `due_date` (open PR #1605) | snags, issues, risks, meeting actions, document slots | hourly policy step (07:00) | due record + owner | notice to the owner |
| `task_reminder` (open PR #3776) | `task_reminders` (user-set time + note) | hourly policy step | personal reminder row | one in-app notice to the setter |

## Tests

`apps/api/test/notification-center.test.ts` (unit tests, no database): the registry (eight channels, mock only at start,
registration by key), the worker path through the registry (mock ok / retry / dead / no adapter), the answer mapping
(2xx ok; 408/429/5xx retry; other 4xx dead), the message text (template of the event, then default, then built-in; link
absolutized; SMS 480 / others 1000 cut), the recipient shape, and the routing decision with stubbed collaborators
(matrix read, readiness, blocked channels with reasons).

## Rollout

Nothing is sent by this PR alone: it adds the module, the registry and the client. The channels activate only when the
admin enters values and flips a toggle, after open PR #2819 (migration 4038) merges. No deploy, no destructive change,
no permission, role, grant or default change.

## The one engine contract

Every emitter, in every module, goes through the engine: `NotificationCenterService.emit()` in the API
(over `notify()`) and `notify_emit` / `notify_one` in SQL. A raw insert into `notifications`, a
module-owned channel table, a second opt-in or delivery log, or a second quiet-hours rule is a defect,
not a shortcut. Report alerts are modes of this engine (instant, scheduled, condition) and share the
one `report_alert_hits` log; they own no SMS, chat or WhatsApp store.

| Concern | The one home |
|---|---|
| Type x method matrix (in-app, push, email, SMS, WhatsApp, Telegram, webhook, chat) | notification policy matrix and its settings page |
| Channel configuration, provider, sender, templates, attempts, backoff | the channel rows read by this registry |
| Personal preferences, opt-outs, snooze, quiet hours | personal notification preferences; `notif_user_quiet` is the only quiet test |
| Digest and escalation | the policy catalogue types and their scheduled steps, emitted through the engine |
| Templates | channel templates with title/event/link/at placeholders, rendered once by the registry |
| Delivery, retry, dead letters, held-for-quiet | the outbound delivery log and worker doors |
| Audit | the audit log rows written by the settings and delivery doors |
| Permissions | admin settings for configuration, own-row doors for personal preferences |
| API and contract | the settings, channels, policy and personal-preference doors in OpenAPI |
| Database | `notifications`, channel rows, delivery log, preferences, `report_alert_hits` |
| Tests and i18n | engine, matrix, channel and alert-mode tests; Arabic and English labels for every surface |

Links and relations stay on the notice itself (task, record, report or settings deep link) and on the
hit or delivery row that produced it, so a notice can always be traced to its trigger, its type, the
methods the matrix chose, and the delivery outcome per method.

## Admin-defined channels (add-ability, 2026-12-12)

A new internet program or a new provider is added entirely from settings, with no coding:
`apps/api/src/notifications/custom-channel.ts` is the definition contract and the one generic adapter.
The admin enters the catalogue key (`custom_` + slug, never a built-in key) and the Arabic/English
labels, the https endpoint (no credentials in the URL), the method (POST/PUT), the auth kind
(`none`, `bearer`, `basic`, `api_key_header`, `hmac_sha256` with configurable header names), the
sender, the JSON payload template (quoted placeholders `{to}` `{sender}` `{text}` `{title}` `{event}`
`{link}` `{at}` `{key}`, JSON-escaped on render), the per-event message templates, the event kinds it
listens to, `max_text`, `max_attempts` and `backoff_minutes`, and extra static headers (never host,
cookie or authorization). The secret is entered write-only and stored sealed by the settings door (the
same AES-256-GCM store as `outbound_channels.secret_enc`); it goes only into its auth header or the
HMAC and never into the body, a log or an error text. `validateCustomChannel` is the save-time check,
`customChannelReady` refuses turning a channel on without its key (unless auth is `none`),
`customChannelDescriptor` is the catalogue entry that joins the type x channel matrix as an extra
column, off by default, and `CustomChannelAdapter.testSend` is the test send from settings through the
real definition before activation. Retry answers map like the built-in channels (408/429/5xx retry,
other 4xx dead). At delivery the worker resolves and pins the endpoint through the outbound SSRF guard
(`resolveWebhookUrl`) before calling `send`, exactly as for a webhook destination. Examples that need
no code: a Discord-style chat webhook (`{"content":"{text}"}`, auth `none`), a local SMS gateway
(`{"to":"{to}","from":"{sender}","text":"{text}"}`, auth `bearer`), any REST provider with an API-key
header or an HMAC-signed body. The definition store and its settings card ride the outbound doors of
open PR #2819 (the sole channel store); this PR adds the contract, the adapter and the tests
(`apps/api/test/custom-channel.test.ts`, fake placeholder secrets only).

## Settings completeness verdict (2026-12-12)

| Criterion | State | Where |
|---|---|---|
| Timing / scheduling | policy reminder hours, escalation days, digest hour, due-date lead days; hourly/daily jobs | policy catalogue, jobs, #1605 (merged), #3885 |
| Types | 25 catalogue types + task_due/task_overdue (#3885); report kinds in #3942/#3927 | notif_catalogue |
| Methods / channels | in-app, email, SMS, WhatsApp, Telegram, web push, webhook, chat; all external OFF by default | this module, #2819, #3887, #3888 |
| Quiet hours | personal DND + snooze, mandatory kinds bypass, held deliveries | 0583 personal layer, #2819 |
| Digest | personal daily/weekly/off + approval digest | personal layer, digest jobs |
| Retry | per-channel max_attempts 1-8 + backoff, dead-letter requeue (audited, never automatic) | #2819 doors, adapters |
| Escalation | per-kind steps (after_hours, to manager/role, max steps) + per-step channels/method and quiet-hours respect (9647, defaults off) | personal/escalation doors, SLA job, `escalation.ts` plan |
| Type x channel matrix | 8 channels wide, mandatory lock on in-app/email | #3889 (migration 9623) |
| Add a channel without coding | definition contract + generic adapter here; center wiring registerCustomChannels/routeCustom/sendCustom; definition store + add door in #2819 outbound_channels | custom-channel.ts, this service |
| Personal per-type choice | every channel (in_app, email, sms, whatsapp, telegram, web_push, webhook, chat, custom_*) per type, one test notif_personal_channel_on | #2819 migration 9651 over the 0583 personal layer |

## Escalation per-step channel/method and quiet-hours respect (2026-12-12, 9647)

Each escalation step carries full settings, all off by default: `channels` (default `[in_app]`),
`method` (`in_app_only` default, or `in_app_and_channels` for a copy to the recipient's own
sms/whatsapp through the one channel store), `respect_quiet_hours` (default false) and
`quiet_hours_action` (`defer` default: wait until quiet hours end; `in_app_only`: bell only).
A mandatory kind never waits. `apps/api/src/notifications/escalation.ts` is the one plan
(`escalationPlan`, exposed as `NotificationCenterService.escalationPlan` /
`escalationSteps()`); the database tick in the channel carrier (#2819, migration 9647) enforces
the same plan, and the admin card in Settings > Alerts edits every field. No second escalation
store and no second quiet test (`notif_user_quiet` remains the only one).
