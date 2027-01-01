# Connect channel threads (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011), the M1/M2 stack (2100/2110), the FT-10 follower (4256/8056), and the adopted E2E trust model. A channel's flow already carries threaded replies (`msg_reply`, `archive_to_thread`); this surface makes threads first-class: a thread panel beside the channel, a Threads view of the channel, and following the threads you care about.

## What this adds
1. **Thread panel**: opening any channel message with replies (or choosing Reply in thread) opens a side panel on the inline end side (left in RTL): the parent message on top, its replies below, a composer of its own. The panel lives beside the channel, so the flow stays readable while you answer.
2. **Reply marks in the flow**: a channel message with replies carries a compact thread mark (reply count, avatars of the latest repliers, time of the last reply); choosing it opens the panel.
3. **Threads view of a channel**: a channel header tab lists the channel's threads (roots with replies), newest activity first, each row the parent line, count, and last reply. Filters: All, Started by me, Following.
4. **Following**: you follow a thread when you start it, reply in it, or are mentioned in it (each a setting); you can follow or unfollow by hand from the panel or the flow mark. The bell work (what reaches Activity vs quiet) stays with the notifications surface; this design only records the follow itself in `message_thread_prefs`.

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.channel_threads` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, channels behave as one flat flow (threads in DMs and groups are untouched: they are the reply mechanics of the base).
- `follow_on_reply` (true), `follow_on_start` (true), `follow_on_mention` (true): the three automatic follows, each its own switch (automatic, so each ships ON but switchable off per the owner rule that automatic features are configurable).
- `show_reply_marks_in_flow` (true): the compact thread marks in the channel flow.
- `max_thread_panel_messages` (200, 50-1000): the panel page size.

## Data and doors
- No new table: threads are messages with a `thread_id`; the follow state lives in `message_thread_prefs` (the M2 pref row gains nothing: follow is already the mute pref's complement - a followed thread is a pref row with `p_muted=false`; the Threads view's Following filter reads it).
- Doors: the existing `msg_reply` gains nothing new; one read door `msg_thread_roots(p_channel uuid, p_cursor)` (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles) lists a channel's thread roots with reply counts and last-reply time, refusing while the door is off, to non-members, and on archived channels (read allowed, the list is all there is: no new replies there). The thread panel itself pages with the existing thread read. No new permission key.

## UI (web; Arabic RTL + English; every brand and dark mode)
- Thread panel: side panel with the parent pinned on top, replies paged, its own composer (mentions, attachments, reactions, pins all work inside: they are message mechanics); the panel header carries Follow/Unfollow and the message's own actions.
- Flow marks: the compact reply-count row under a channel message; in RTL the mark and the panel honor start/end sides; avatars in the mark are the latest three repliers.
- Threads view: the channel header gains "المواضيع" / "Threads" with the three filters; a row opens the thread panel.
- Keyboard and screen-reader paths complete (roving tab index, Arabic-aware names, panel focus trap with return to the flow); empty/loading/error states via `States.tsx`.

## Notifications
None of their own. What a followed thread sends to Activity or quiet is the notifications surface's decision; this surface records only the follow.

## E2E stance
Threads are message structure, not content: counts, roots, and follows are metadata the server may hold for E2E channels without reading anything; the panel decrypts on the device like the flow.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. A side panel, not a full page: **yes** - the channel flow must stay visible while answering.
2. Threads in DMs and groups unchanged: **yes** - their reply mechanics already thread; this surface is the channel reading of threads.
3. Following is per person and private: **yes**; nobody sees who follows a thread.
4. Follow state reuses `message_thread_prefs`: **yes** - no new table; a follow is a pref row with mute off.
5. Archived channels: the Threads view reads, nothing writes: **yes** (the base rule).
6. Audit: follow/unfollow is **not** an audit row; the setting change is audited like every guarded setting.

## How it would be built (migration number from master)
- One migration: the guarded setting + guards, the `msg_thread_roots` read door; mirror byte-identical.
- Web: the thread panel, flow marks, the Threads view and filters, follow/unfollow actions; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, non-member, archived read-only, counts), web tests (panel RTL, focus return, marks, filters, keyboard), settings-door test.

## As built
Nothing. Design only; the door is OFF and no door or code exists yet.
