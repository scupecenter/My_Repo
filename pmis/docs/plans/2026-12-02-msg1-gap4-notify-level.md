# MSG-1 GAP-4: per-thread notify level

Stacked on M2 (#1918, branch `m2-channels`). Migration 2893 (prisma dir and db/sql file carry the same number). No new table, permission key, role, grant or RLS policy: one column on the existing own-rows table `message_thread_prefs` and an optional fourth argument on its existing door `msg_set_thread_pref`.

## What it does
Every member picks a notify level per thread: `all` (the default, today's behaviour: a reply notifies every other member) or `first_unread` (a reply notifies the member only while no unread `message_received` notification that links the thread is still waiting; opening the thread clears it and the next reply notifies again). The level is personal: it changes nothing for the other members.

## How
- `message_thread_prefs` gains `notify text NOT NULL DEFAULT 'all'` with a CHECK of the two levels. Existing rows keep `all`.
- `msg_set_thread_pref(uuid, boolean, timestamptz, text)`: the fourth argument is optional; when it is not sent (NULL) the current level is kept, so today's callers are unchanged. An unknown level is refused with `check_violation`.
- `msg_reply` gains one more skip clause: a member with `first_unread` who already has an unread `message_received` notification that links `/messages/<thread>` is not notified again.
- The API: `PUT /messages/threads/{thread_id}/prefs` takes the optional `notify`; `MessageThread` gains `notify` (the caller's level, default `all`).
- The web: a "Notify" selector (Every reply / Until read) next to the mute button in the channel bar; the mock keeps a per-member level.

## Not here
Quiet hours (DND): they wait for the owner's decision (M7). Only the level above is built.

## Tests
db-security `tests/db-security/cases/MSG4_notify_level.sql` (no direct write of the level by the application role, the door refuses a non-member and an unknown level, a mute-only call keeps the level). Web test: the selector switches the level and back. CI runs both.
