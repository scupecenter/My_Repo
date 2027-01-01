# Connect pins (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011), the M1/M2 stack (2100/2110; per-person thread prefs live in `message_thread_prefs`), the FT-10 follower (4256/8056), and the adopted E2E trust model. Pins are how a thread keeps what matters reachable: pinned **messages** inside a thread, and pinned **threads** at the top of your own list.

## What this adds
1. **Pinned messages in a thread**: any participant pins a message in a DM or group; in a channel, the channel's admin (`msg_channel_admin_of`) pins. A thread header entry opens the Pinned panel: every pinned message, newest pin first, each one jumping to the message in context. Unpin from the panel or the message. The message carries a small pin mark.
2. **Pinned threads in your own list**: a person pins a thread (DM, group or channel) to the top of their own thread list, before all unpinned threads; pinned threads order among themselves by latest activity. Pin and unpin from the list row or the thread header. This is per person and private, like the mute pref.
3. **Caps and honesty**: both caps are settings; at the cap the pin action says so, never silently drops the oldest.
4. **Realtime**: pins ride the same push/sync contract; the Pinned panel and the list update without a reload, offline changes queue and reconcile (message pin: last write wins per message; thread pin: per person).

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.pins` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, nothing pins and the panels do not show.
- `max_pinned_messages_per_thread` (20, 1-100): the per-thread cap.
- `max_pinned_threads_per_user` (10, 1-50): the per-person cap.
- `channel_pinners` (`admins`, or `everyone`): who pins in a channel (DMs and groups stay every participant).
- `show_pin_event_in_thread` (true): a content-free system line in the thread records who pinned or unpinned (the message itself is the content; the line carries no quote).

## Data and doors
- Message pins: new table `message_pins` (`message_id`, `pinned_by`, `created_at`; primary key `message_id`): RLS ENABLE+FORCE, definer-only policy, KEEP row in data-reset.md, `pmis_reset_owner` grant, dual REVOKE lines. A message has one pin row; repinning moves its `created_at`.
- Thread pins: `message_thread_prefs` gains `pinned_at timestamptz` (no new table, the M2 pref row it already is).
- Doors (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): `msg_pin(p_message uuid, p_on boolean)` and `msg_thread_pin(p_thread uuid, p_on boolean)`. Each refuses while the door is off, over a cap, by a non-participant (`msg_is_participant`), by a muted channel member, in an archived channel, or (channels, `channel_pinners=admins`) by a non-admin; a tombstoned message cannot be pinned and an existing pin dies with the tombstone (the row stays, the panel skips it). Both idempotent. The thread read carries the pinned ids and the panel read joins them, so no third door. No new permission key.

## UI (web; Arabic RTL + English; every brand and dark mode)
- Pin action in the message hover bar and long-press sheet; the Pinned panel slides over the thread (start side in RTL), each row showing sender, time, the first line, and jump-to-context; a pin glyph marks pinned messages in the flow.
- Thread list: pinned threads sit in a "المثبّتة" / "Pinned" group at the top with the pin glyph; the row menu and the thread header carry Pin/Unpin.
- Keyboard and screen-reader paths complete (roving tab index, Arabic-aware names); empty/loading/error states via `States.tsx`; toggles optimistic with Undo (`lib/optimistic.ts`).

## Notifications
None of their own: a pin is visible inside the thread and never needs a push. The optional system line (`show_pin_event_in_thread`) is in-thread only, never a notification kind.

## E2E stance
A pin mark is metadata about a message id, not content: the server may hold pin rows for E2E threads without reading anything, so pins work unchanged in E2E threads. The Pinned panel there decrypts on the device like the thread itself.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. Two pin kinds (messages + threads) in one surface: **yes** - each is half a feature alone.
2. Channel pinning restricted to admins by default: **yes** (`channel_pinners=admins`); groups and DMs pin by any participant.
3. A system line for pin events: **shown** by default, content-free, switchable off.
4. Pinned messages survive the message being edited: **yes** (the pin marks the message, not a version); they do not survive its tombstone in the panel.
5. Audit: pin and unpin are **not** audit rows; the setting change is audited like every guarded setting.
6. Caps refuse with a clear message: **yes**; no silent oldest-drop, ever.

## How it would be built (migration number from master)
- One migration: `message_pins` (RLS, KEEP row, dual REVOKEs), the `message_thread_prefs.pinned_at` column, the guarded setting + guards, the two doors, the thread-read payload extension; mirror byte-identical.
- Web: message pin action + mark, the Pinned panel, the thread-list Pinned group and row action, push/sync handlers; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, caps, channel admin rule, muted/archived/non-participant, tombstone, idempotency, RLS), web tests (panel, RTL, keyboard, optimistic undo), settings-door test.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
