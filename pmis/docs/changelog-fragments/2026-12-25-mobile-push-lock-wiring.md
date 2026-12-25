# Mobile companion wiring: push sanitization and session lock (items 105, 108, 109, 113)

- The APNs/FCM sender now passes every alert (and the admin test alert)
  through `sanitizePushPayload`: only a bare kind code and the
  notification identifier leave the server; content smuggled in either
  field collapses to the neutral sync kind / empty identifier.
- The narrow interface read also returns the server-resolved
  `interface` (isolated contractor for guest/external principals, none
  for a revoked principal, null for staff whose assignments resolve in
  the shell) and `locked` (kill switch or revoked principal).
- Offline sync refuses a revoked principal (ended guest, suspended or
  disabled account) with 403 and one `mobile.session.locked` Outbox
  event; queued work stays locked on the device, never applied.
- No second app, no heavy editors on mobile, no mobile-specific cron.
