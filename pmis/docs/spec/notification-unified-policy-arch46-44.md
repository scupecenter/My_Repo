# ARCH46-20261221-44 — Unified notifications, mobile, archive/delete

One central unit (`NotificationCenterService.emit` -> `notify()`, guarded by
`check-notify-writer.sh` in this carrier), one mobile path (`mobile_push`
routed by the center to connect-mobile; no direct senders), and one
archive/delete lifecycle, implemented in
`pmis/apps/api/src/notifications/notification-unified-policy.rules.ts` with
tests in `pmis/apps/api/test/notification-unified-policy.test.ts`.

Settings key `notification.lifecycle` (safe defaults): archive after 180d,
soft-delete after 365d archived, 30d restore window, hard delete OFF by
default (admin + reason + audit when enabled), mobile push on, quiet hours
respected (mandatory bypasses). Legal hold and mandatory-unread never move.
Manual archive/delete/restore/purge are owner- and project-fenced.
