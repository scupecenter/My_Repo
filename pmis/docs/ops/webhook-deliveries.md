# Webhook deliveries: lifecycle and failures

Outbound webhooks (Settings > Integrations > Outbound, off by default) POST record events to destinations an administrator registers. This note is the operator view of what happens to one delivery.

## Lifecycle

1. A recorded event writes one `queued` delivery row per matching active destination.
2. A worker wakes every 30 seconds and claims up to 10 due rows (a claimed row is leased for 2 minutes, so a crashed worker never loses it).
3. Each claim is POSTed with a 10-second timeout. The URL is re-validated at send time (the DNS answer may have changed since the destination was saved), private and loopback addresses are refused, and redirects are not followed. Only https targets are accepted.
4. Success marks the row `sent` with the HTTP status. Failure records the status or error and schedules the next attempt: 1 minute after the first failure, 5 minutes after the second. After the third failed attempt the row is `dead` and is not retried again.

Every worker run that had something to send writes one System Log job row (`outbound_send`) with sent/failed counts.

## Reading failures

Settings > Integrations > Outbound lists the last 100 deliveries with their state, last HTTP status and last error (administrators only). A destination that keeps producing `dead` rows usually means its endpoint is down or its secret no longer matches; fix the receiver, then re-enable or rotate the destination.

## Receiver side

Each POST carries `x-gsdn-timestamp` and `x-gsdn-signature` (`sha256=<HMAC-SHA256 of timestamp.body with the destination secret>`). Receivers should verify both and reject old timestamps. The secret is stored encrypted and is never returned by the API after the destination is saved.

Nothing here changes the off-by-default default, any permission, or any retry value; those live in migration 0613 and the outbound worker.
