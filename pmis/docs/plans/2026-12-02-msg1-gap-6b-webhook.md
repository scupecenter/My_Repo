# MSG-1 GAP-6b: outbound webhook event(s) meeting_scheduled, meeting_cancelled

Stacked on M3 (#1920). Migration 2891 (prisma dir and db/sql file carry the same number). No new table, queue, signing, log, permission key or RLS policy.

## What it does
A webhook (or e-mail) destination of Settings > Integrations > Outbound can list the new kind(s). When a meeting is scheduled or cancelled, one delivery per destination that lists the kind is queued in the existing outbound engine (D8), exactly as `attendance_punched` does for M4.

## Off by default, twice
Nothing is sent unless the outbound switch is on and a destination lists the kind. Existing destinations are not changed.

## Payload
Ids, a time and a link path only. No names, no message text, no phone numbers, no minutes. A failure in the trigger never blocks the write that fired it.

## Parts touched
The database list of kinds (`outbound_event_kinds()`, read and appended, so kinds from other modules are kept), the API list `OUTBOUND_EVENT_KINDS`, the English and Arabic labels, the web mock list, a trigger `z_outbound_meeting_events`, one db-security case. Merge note: the kind lists are one-line additions next to M4's `attendance_punched`; a union keeps both.

## Tests
db-security `tests/db-security/cases/MSG6B_outbound.sql` (the trigger function is not callable by the application role). CI runs it.
