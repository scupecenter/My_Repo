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
