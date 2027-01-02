# The complete notification options matrix (type x channel) + complete channel settings

Status: built. Migration 9623, contract 0.15.9623. No new N-number: the numbers around this work are
taken (N-064 email-in on main, N-065 SSO, N-066 dashboard, N-068 collapsible groups, N-069 skip-to-content),
so this spec uses the descriptive name `notification-options-matrix.md`.

## Why

The verification report (2026-12-11) found the options matrix partial: the policy page (Settings > Alerts >
Policy) offered only in-app and email per type, SMS/WhatsApp had no settings at all, and the Outbound page
listed whatsapp/sms/telegram as text while the `chat` kind only accepts Slack/Teams. Ahmed's decision
(15:07–15:08 EET Dec 11): the notifications system is a separate system with COMPLETE options — what type is
sent, by which method, with settings linked to the other records — and the settings must be complete for
EVERY channel even when it is not active yet: present, turned off, and working the moment the admin enters
values and flips the toggle. Nothing missing.

## What it is

- **The matrix is eight channels wide.** Every governed notification type (the 25 catalogue types of
  `notif_catalogue()`) now has a switch for in-app push, email, SMS, WhatsApp, Telegram, web push, webhook
  and chat. Migration 9623 opens the save function (`admin_set_notification_policy`) to the six new keys,
  keeps them off by default (catalogue defaults false; a stored row keeps them false unless the admin switches
  one on), keeps in-app/email required on every row, and keeps the mandatory lock on the two channels a
  mandatory type has on by default. The read path (`notif_policy_view`) and the gate already read channel
  keys generically, so no other function changes.
- **Every row carries its record.** The matrix shows, per type, the record it notifies about and its
  deep-link pattern where the code fixes one (a task link is `/tasks/{id}`); other rows show the record kind
  and the notice itself carries the link. The full table is below.
- **Complete settings for every channel, all present, all off by default.**
  - In-app push: the matrix itself, plus the personal layer that already exists (quiet hours / snooze,
    mandatory kinds, `notif_user_quiet`).
  - Email: a complete SMTP surface (Settings > Alerts > Mail) — host, port, TLS mode, username, password
    write-only, from address, certificate check, live status and counts, and a test-mail button. The values
    live in the server environment file (`SMTP_HOST`, `SMTP_PORT`, `SMTP_TLS`, `SMTP_USER`, `SMTP_PASS`,
    `SMTP_FROM`); the app never stores keys, the same rule as web push. With no SMTP configured mail is only
    logged and the test endpoint answers 422 `mail_not_configured`.
  - Web push: a complete dormant VAPID surface (Settings > Alerts > Web push) — public key, private key
    write-only, subject, with validation — next to the existing subscription counts. The keys live in the
    server environment file (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`).
  - SMS / WhatsApp / Telegram: the complete surface is the Channels card of open PR #2819 (migration 4038):
    per-channel rows (enabled, provider, sender, has-key, templates + preview, max attempts, backoff, counts
    queued/held/sent/dead in the last 24h, last error) and the settings doors. This PR does not duplicate
    that card or its MSW handlers; the matrix page points at it. Until #2819 merges, the messenger channels
    report "not installed" in the registry readiness check of PR #3881.
  - Webhook + chat: the existing Outbound destinations (webhook, email, chat). The matrix page now says
    plainly that `chat` is a Slack or Microsoft Teams incoming webhook only — not WhatsApp, SMS or Telegram.
    Open PR #2819 replaces the misleading Outbound text with the Channels card and adds whatsapp/sms/telegram
    destination kinds; this PR does not edit that page, so the two do not conflict.
- **MSW (M9).** The missing handlers are added: `GET /settings/partial-credit` (plus its `PUT`, the same
  door the page already calls) in `handlers.settings.ts`, and `GET /dashboard/share-links` (empty list) in
  `handlers.dashboard.ts`. The channels handlers are NOT duplicated — they already exist in #2819.

## What it is not

- **Not an activation.** No SMTP, VAPID or JOBS activation. Email stays "configured → sends; not configured
  → logged" and web push stays dormant until its keys exist. The admin enters the values on the server, the
  pages then show them, and the channels work at once with no more building.
- **Not a second channels table, not migration 1005.** The `outbound_channels` table is migration 4038 of
  open PR #2819. This PR creates no table.
- **Stored SMTP/VAPID door (migration 11987).** The complete SMTP and VAPID values are entered in Settings and
  kept in the sealed dormant store `notification_transport_settings` (secret sealed AES-256-GCM, write-only,
  `has_secret` only, both rows OFF by default). The runtime still reads SMTP/VAPID only from the server
  environment: the activation gate is unchanged and saving never activates SMTP, VAPID or JOBS
  (`effective_enabled` stays false).
- **Not a wider `NotifyChannel` enum.** The `notifications` table still carries in-app/email rows only. The
  six new channels are enforced by the routing decision (`NotificationCenterService.channelsFor` / `route()`
  of PR #3881) and the transports that fan out to them (mail trigger 0055, outbound engine/worker 0613/4038,
  web-push sender 0256), not by the insert gate. Widening the enum is a follow-up.
- **Catalogue completed (migration 11987).** `expiry_radar`, `daily_digest`, `weekly_digest` and
  `approval_digest` gain matrix rows (not mandatory, email and every extra channel off by default).

## Links / relations / triggers / input / output

The matrix rows are the 25 catalogue types. The kinds of the verification report map to them as follows
(`kind` is the coarse category the writer stores; `type` is the governed catalogue row).

| Kind / concept | Catalogue type(s) | Links / relations | Trigger | Input | Output |
|---|---|---|---|---|---|
| `approval_due` | `task_submitted_review`, `task_submitted_approval`, `approval_overdue_reminder`, `approval_overdue_escalation`, `no_holder` | task or register record waiting at a level; `notifications` deep link `/tasks/{id}` (task) or the record link | hourly policy step, reminder hours / escalation days | waiting item + holders | notice to holders → Team Leads → System Admins, via the chosen channels |
| `task_due` / `task_overdue` | — (not catalogued; parallel worker 4) | `task_instances` (task, due date, ball holder), `/tasks/{id}` | hourly policy step, lead window / past due | task record + due date + assignee | notice to the assignee via the chosen channels |
| `idle_task_alert` | `task_idle` | `task_instances` (idle working days), `/tasks/{id}` | hourly policy step, `dashboard.settings.stale_idle_days` | idle task + Team Leads | notice to Team Leads |
| `sla_escalation` | `sla_exceeded` (and `sla_near_max` for the warning) | `task_instances` + `sla_rules`, `/tasks/{id}` | hourly + daily job | overdue task + escalation role | notice to the escalation role |
| `expiry_radar` | `expiry_radar` | register rows (permit, lease, billing, equipment); Matrix holders / responsible | daily job `expiry_radar_notify()` | expiring record + lead time | one notice per record for the tightest lead time reached |
| `safety_cert` | — (not catalogued; kind `team_safety_cert`) | contractor rules (`safety_cert_lead_days`, `recipient_roles`) | contractor daily alerts | team + certificate expiry | reminder to the roles named in the contractor rules |
| `calendar` | `holiday_tentative_reminder` (holidays); other calendar reminders not catalogued | calendar (`reminder_days`) | calendar rules | calendar date | reminder to the calendar audience |
| `daily_digest`, `weekly_digest`, `approval_digest` | `daily_digest`, `weekly_digest`, `approval_digest` | `notifications` (digest of pending items) | daily job at the policy hour | pending items per person | digest notice |
| `contractor_alerts` | — (not catalogued) | contractor rules | daily job `contractor_alerts` | contractor + rule | notice per contractor rule |
| `notify_admins` | — (not catalogued) | `users` (System Admins) | `POST /me/notify-admins` | signed-in user + message | notice + mail to System Admins |
| `template_change_notice` | — (not catalogued) | template rules | job tick `template_change_notice` | template + change | notice per template rule |
| `module_no_grants` | — (not catalogued) | module rules | job tick `module_no_grants` | module | notice per module rule |
| `task_assigned` | `task_submitted_review`, `task_submitted_approval` | task, `/tasks/{id}` | assignment / submission | task + holder | notice to the holder |
| `task_rejected` | `task_rejected` | task, `/tasks/{id}` | return with a note | task + holder | notice to the holder |
| `absence_alert` | `assignee_absent`, `holder_deactivated` | task, `/tasks/{id}` | absence / deactivation | task + Team Leads | notice to Team Leads |
| `import_batch` | `batch_upload_pending`, `batch_upload_result` | upload batch | batch submitted / decided | batch + holder / affected user | notice to the holder / affected user |
| `snag_raised`, `snag_closed`, `snag_review` | `snag_opened`, `snag_closed`, `pac_blocked_by_snags` | snag on a register record | snag opened / closed / PAC blocked | snag + holder / Team Lead | notice to the holder / Team Lead |
| `holiday_tentative` | `holiday_tentative_reminder` | calendar | 14 days before a tentative holiday | holiday + System Admins | notice to System Admins |
| `system` | `structural_freeze_lifted` | structural freeze | freeze lifted | freeze + System Admins | notice to System Admins |
| `security_alert`, `mfa_exemption` | `repeated_failed_sign_in`, `callback_account_mismatch`, `audit_integrity_failure`, `retention_reduced`, `mfa_exemption_granted`, `mfa_exemption_revoked`, `admin_override_used` | sign-in event / audit log / retention / MFA / override | the security event | event + System Admins | mandatory notice to System Admins (locked on) |

## Settings doors

No new API routes. The matrix uses the existing doors (`GET/PUT /settings/notification-policy`,
`GET /settings/notification-policy/catalogue`); the email page uses the existing `GET /admin/mail/status` and
`POST /admin/mail/test`; the web-push page uses the existing `GET /admin/web-push`. The messenger doors
(`GET/PUT /settings/integrations/outbound/channels`, test, requeue) are built by open PR #2819.

## Merge order

Open PR #2819 first (migration 4038, Channels card, MSW channels handlers), then PR #3881 (centralized
module + registry, `channelsFor`/`route()` read the eight-channel matrix this PR stores), then this PR.
#2819 and #3881 do not touch the policy save function or the matrix page, so this PR has no conflict with
either on those files. This PR does not touch `OutboundSettings.tsx` (both #2819 and this PR would otherwise
edit it) or `app.module.ts`.

## Verification

- Base main head verified unchanged before branching: `53d1efea250fd202def2f15cac8ab5104ae283da`.
- Migration number: 9620 was verified free when this work started, but two sibling PRs claimed it while
  this PR was being built (open PR #3883 Slack and open PR #3885 task-due), so the migration was renumbered to
  9623. 9623 is verified free (zero code-search hits; no open PR title claims it; the newest open PR is #3888).
  The four patch anchors were each verified unique in the stored function text.
- Tests included: API database test `notification-options-matrix.test.ts` (catalogue defaults, view
  round-trip, gate sanity, save-function text guard) and web test `notificationOptionsMatrix.test.tsx`
  (eight switches per row with the six new ones off, record column, dormant email fields + check + test-mail
  422, dormant VAPID fields + check). They run in CI; no clone and no local test run in this environment.


## Engine contract

This matrix is the type x method decision of the central notifications unit: in-app, push, email,
SMS and WhatsApp (plus Telegram, webhook and chat) are chosen here once per type, with personal
preferences, the one quiet test, digest and escalation applied by the engine. Emitters use
`notify_emit` / `notify()` only; report alerts are engine modes sharing the one hit log and keep no
channel store of their own. Notifications are a separate central unit, not part of Connect.
