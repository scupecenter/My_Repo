# Presence and suggestions on a locked record — operations (C4-5, 0.15.10461)

## Presence (display only)

Presence answers "who is viewing or editing this record now" (Google Docs-style). It never blocks anyone and never replaces
the governance lock. Heartbeat 30 s, stale after 2 minutes. The five record kinds need `presence_enabled`
(`record_presence_settings`, off by default, System Admin only); the old kinds (`record`, `task`) are unchanged.

- `edit_presence_ping(kind, id)` / `edit_presence_ping_field(kind, id, field)` / `edit_presence_hide(kind, id, hidden)`.
- `edit_presence_list(kind, id)`: the other current editors with the field each one edits. Hidden rows are never listed.
- `edit_presence_state(kind, id)`: the lock state (locked, reason, who, when) — the early warning. An editor who opens a form
  while the record is being locked sees the lock before saving and keeps their draft; the draft is never dropped (m-8).

## Suggestions mode

A suggestion names the record, the field, the proposed value, the suggester and a reason. One pending suggestion per
(record, field, suggester). Only the holder of the lock right accepts or rejects, with a reason, and a step-up.

- Accept applies the value as a system write through the guard (the guard exempts writes with no signed-in actor; the audit
  row still names the decider). The field must be a real column of the record's table; array columns cannot be suggested.
- Reject and withdraw only change the state. If the lock is lifted, pending suggestions are void (never decidable after).
- Audit: `record_suggestion` / `record_suggestion_accept` / `record_suggestion_reject` / `record_suggestion_withdraw`,
  before/after with reason. Notifications: new suggestions and decisions go to the lock owner and the suggester as
  `followed_change`; followers are notified the same way when the follow store is present.
