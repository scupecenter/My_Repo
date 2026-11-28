# Record-event webhooks (spec)

Status: spec first, the code follows once #563 (D8 outbound notifications to a webhook or an email address, 0.15.475) merges. No second webhook engine. Planned migration 0734 (rechecked at push time).

## What it is
#563 already delivers outbound notifications to a webhook or an email address. This change adds **per-event kinds for register records** (created, status changed, approved, deleted) as new event kinds in that same engine, so a System Admin can send a signed message to an outside system when a record changes.

## Rules
- Reuse #563: its signing, retry, delivery log and settings. No new engine, no new queue.
- Each destination chooses the kinds and registers it wants. Nothing is sent until a System Admin adds a destination.
- The payload carries ids, the register key, the event kind, the time and a link path. It carries no field values, so no data leaves that the receiver cannot fetch with its own rights.
- Failure never blocks the user's action: the event is queued after commit and retried by the existing job.
- Audit rows on add, change and remove of a destination; rate limit on the settings routes.
- No dependency change, no public link.

## Build plan
1. Wait for #563 to merge, then rebase.
2. Add the event kinds to the kind catalogue and the emit points (one helper called from the existing record services).
3. Settings UI: choose kinds in the existing destination form, EN and AR.
4. Tests: kind selection, signed payload has no field values, retry, no emit without a destination.

## Covered / excluded
Covered: record created, status changed, approved, deleted for registers. Excluded: field values, files, personal data, comments.
