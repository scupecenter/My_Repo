# Connect reactions (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10: the seven Connect web-surface designs are adopted as they land, decisions recorded in the spec; each surface is built as its design completes, chain dependency rules unchanged). Stacked on the messaging base (0010/0011), the M1/M2 stack (2100/2110, PRs #1920/#2230), the FT-10 follower (4256/8056) and the LiveKit adoption (2026-12-09). Connect Chat is the internal communication hub on the Connect web top bar and Connect Mobile; reactions are its lightest reply.

## What this adds
1. **One-tap emoji reactions on any chat message** (DM, group, channel), benchmarked on the global standard (Slack/Teams/WhatsApp): a reaction bar on hover (desktop web) and on long-press (mobile web and Connect Mobile), a quick set plus a full picker, and the same tap again removes your own reaction.
2. **Grouped counts under the message**: one chip per emoji with its count; your own reactions are highlighted in the accent colour; the chip names its people on hover/long-press ("أحمد عمران و 2 آخرون" / "Ahmed Omran and 2 others"); the chip toggles your reaction of that emoji.
3. **Realtime**: reaction changes ride the same push/sync contract as messages (siteconnect push slice), so every open thread updates without a reload; offline changes queue in the briefcase and reconcile by (message, person, emoji) on reconnect, last write wins.
4. **Everywhere a message shows**: the thread view, thread previews that quote a message, and the search result cards keep each message's reaction chips; a tombstoned (deleted) message keeps no visible reactions.

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.reactions` (no new setting key family; the guarded-settings pattern of 2110), through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, no reaction can be added, changed or read, and threads behave exactly as the base left them.
- `quick_set` (["👍","✅","❤️","😂","😮","🙏"]): the one-tap bar; the full picker always offers the whole approved set.
- `allowed_emojis` (the full approved list, default the quick set plus the common work set; an empty list = quick set only): which emoji may be used at all.
- `max_per_message_per_user` (3, 1-20): how many different emoji one person may put on one message.
- `show_names` (true): whether the chip names its people or shows the count only (a privacy display choice, per thread preview density).
- `notify_author` (true): the author gets an in-app notification of new reactions on their messages (kind `message_reaction`, content-free, batched per message, honouring the recipient's notification prefs and muted threads).

## Data and doors
- New table `message_reactions` (`message_id`, `user_id`, `emoji`, `created_at`; primary key (`message_id`, `user_id`, `emoji`)): RLS ENABLE+FORCE, definer-only policy, KEEP row in data-reset.md, `pmis_reset_owner` grant, dual REVOKE lines (`FROM sham_app, pmis_app`), exactly the table pattern of the M2 stack.
- One door `msg_react(p_message uuid, p_emoji text, p_on boolean)` (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): refuses while the door is off, while the emoji is not allowed, over the per-person cap, on a tombstone, in an archived channel, by a muted channel member, or by anyone who is not a current participant (`msg_is_participant`); idempotent (adding an existing reaction or removing an absent one is a no-op). The thread read carries reactions in the message payload (grouped chips + the caller's own), so no second read door.
- No new permission key: participation and the channel rules of the base decide, as with edit/delete (ownership and windows) in 2100.

## UI (web; Arabic RTL + English; every brand and dark mode)
- The reaction bar opens above the message in LTR and flips logically (start/end, never physical left/right) in RTL, per the design-quality guard; the chips sit under the message body, aligned to the message's own side (own messages end, others start).
- Keyboard: the bar is reachable and operable by keyboard (roving tab index, Enter toggles, Escape closes), with an Arabic-aware accessible name per chip ("أزل إعجابك" / "Remove your 👍").
- Empty, loading, no-permission and error states use the shared `States.tsx` components; the toggle is optimistic with an Undo notice on failure (`lib/optimistic.ts` pattern).

## Notifications
In-app only (the M1 program scope: no e-mail or SMS). Kind `message_reaction`, content-free ("أحمد تفاعل 👍 على رسالتك" / "Ahmed reacted 👍 to your message"), batched per message within a short window, never for your own reaction, silenced on muted threads (`message_thread_prefs`), honouring the recipient's prefs and `notify_author`.

## E2E stance
Aligned with the adopted E2E trust model: in an E2E thread a reaction is content (it speaks about a ciphertext message), so it rides inside the encrypted envelope like a message and the server stores no readable reaction row for that thread. Until the E2E build lands, the table simply never holds rows for `e2e` messages; the design records the stance so the E2E follower adds no schema change.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. One person's repeated reaction with the same emoji toggles off: **yes** (the global standard).
2. Several different emoji per person per message: **yes**, capped by `max_per_message_per_user` (default 3).
3. Custom/uploaded emoji: **no** in this surface (the approved list only; custom emoji is a follow-up spec).
4. Reactions on announcements (the 0011 announcement pop-up): **no** — announcements keep their agree/disagree answer, reactions are chat-only.
5. Audit: reaction changes are **not** audit rows (noise); the rate limit and the doors are the guard. The setting change itself is audited like every guarded setting.
6. Names on chips: **shown** by default (`show_names`), a display choice in Settings, never a permission.

## How it would be built (after the design lands; migration number from master, never invented)
- One migration: the table (RLS, KEEP row, dual REVOKE), the guarded setting insert + guards, `msg_react`, the thread-read payload extension, the notification kind; mirror `db/sql/<n>_connect_reactions.sql` byte-identical.
- Web: the reaction bar and chips components on the Connect Chat thread view, the picker, the optimistic toggle, the push/sync handler; palette labels EN+AR; openapi contract entry `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, cap, archived, muted, tombstone, non-participant, idempotency, RLS), web component tests (RTL, keyboard, optimistic undo), and the settings-door test pattern of the guarded keys.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
