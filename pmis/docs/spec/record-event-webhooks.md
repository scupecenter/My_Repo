# Record-event webhooks

Status: built (migration 0860, contract 0.15.860) on the merged #563 engine (D8, 0.15.475). No second webhook engine.

## What it is
#563 already delivers outbound notifications to a webhook or an email address. This change adds **per-event kinds for register records** (created, status changed, approved, deleted) as new event kinds in that same engine, so a System Admin can send a signed message to an outside system when a record changes.

## Rules
- Reuse #563: its signing, retry, delivery log and settings. No new engine, no new queue.
- Each destination chooses the kinds and registers it wants. Nothing is sent until a System Admin adds a destination.
- The payload carries ids, the register key, the event kind, the time and a link path. It carries no field values, so no data leaves that the receiver cannot fetch with its own rights.
- Failure never blocks the user's action: the event is queued after commit and retried by the existing job.
- Audit rows on add, change and remove of a destination; rate limit on the settings routes.
- No dependency change, no public link.

## How it is built
- Four kinds join `outbound_event_kinds()`: `record_created`, `record_status_changed`, `record_approved`, `record_deleted` (a record being voided; nothing is hard-deleted).
- One emit point: the trigger `z_outbound_record` on `register_records`. It does nothing while sending is off or the export lock is on, and it never raises, so the user's action is never blocked.
- `outbound_destinations.registers` (empty = every register) limits a destination to chosen registers. The save function checks the keys exist and audits the change.
- Payload keys: `event`, `register_key`, `record_id`, `entity_id`, `at`, `link` (a path). No field values.
- Signing, retry (3 attempts), the delivery log, the kill switch and the audit rows are the #563 ones. A new version of a record is not an event.
- Settings: the existing Settings, Alerts, Outbound destination form lists the new kinds and shows a register filter once a record kind is ticked, EN and AR.
- Tests: API (kind and register validation, payload keys) and web (register filter, kinds in the overview).

## Covered / excluded
Covered: record created, status changed, approved, deleted for registers. Excluded: field values, files, personal data, comments.
