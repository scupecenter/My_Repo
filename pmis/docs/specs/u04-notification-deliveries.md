# U-04: one delivery record per notification and channel

## Problem
A notification reaches a person through up to four paths: the in-app bell, Web Push, mail and outbound webhooks. Each path keeps its own state (`mail_outbox`, `push_subscriptions` cursors, `outbound_deliveries`), so "did it reach them" has no single answer and no single screen.

## Decision
One table, `notification_deliveries(notification_id, channel, status, attempts, next_attempt_at, last_error)`, written when a notification is stored. Unique per notification and channel. Channels: in_app, push, mail, webhook. Statuses: queued, sent, failed, skipped. The three senders keep working as they are; they now also update their row.

## Rules
- in_app: `sent` when stored. push: `queued` when the person has a registered browser; the push sender updates it (ok sent, failed failed, gone skipped when no browser is left). mail: mirrors the `mail_outbox` row `mail_on_notification()` queued (linked by `ref_id`), kept in step by a trigger on its status. webhook: one row, the worst status across the notification's `outbound_deliveries` rows.
- A status row never breaks the change that notified (errors are logged and swallowed).
- Read only: `GET /admin/notification-deliveries` (System Admin or a delegate of admin.settings view): counts per channel and status, latest rows. Card in Settings > Notifications with hover hints, EN and AR.
- Per-user choices stay in `notification_user_prefs`; this PR does not change them or any send decision.

## Not in this PR
Moving the retry and dead-letter policy of the three senders into one place, and digest and quiet hours per channel. They need the rows first and are separate PRs. Rows are deleted with their notification and by data reset (a log).

## Existing data
No backfill. Rows exist for notifications created after the migration.

## Migration
4430, additive: one table, five functions, three triggers (on `notifications`, `mail_outbox`, `outbound_deliveries`), `data_reset_plan` patched in place.
