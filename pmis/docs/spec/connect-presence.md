# Connect presence (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011) and the M1/M2 stack (2100/2110). Presence answers "can I reach them now?": the four owner states (Available / Busy / Away / DND), a person's own status note with an expiry, and honest privacy: nobody is tracked, everything is a choice.

## What this adds
1. **Your presence**: a colored dot on your avatar everywhere avatars show (thread list, composer mentions, member lists): green Available, orange Busy, grey Away, red DND. Available and Away are automatic (activity-based); Busy and DND are set by hand and hold until you change them or their expiry ends.
2. **Status note**: an optional short note beside your presence ("في اجتماع حتى 3" / "In a meeting until 3") with an optional clear-after time; shows on hover and on your profile card.
3. **Automatic Away**: after an idle window (setting) with no app activity, presence flips to Away; any activity flips it back (unless Busy/DND holds). Closing the app flips to Away after a short grace (so a laptop sleep does not read as "at the desk").
4. **Privacy by choice**: who sees your presence is a personal setting (everyone / my organization / nobody), and the master door is OFF: while off, no presence is collected or shown, anywhere.

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.presence` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, no dots, no notes, no collection.
- `away_after_minutes` (10, 1-60): the idle window before automatic Away.
- `offline_grace_seconds` (60, 10-300): the grace before a closed app reads as Away.
- `default_visibility` (`organization`, or `everyone` / `nobody`): the organization default each person's own setting overrides.
- `show_last_seen` (false): whether the exact "last active" time shows on hover; automatic-adjacent, so it ships OFF (owner rule: automatic features default off).
Personal (per user, in `ui_prefs.connect`): `visibility` override, `status_note`, `status_clear_at`, and the held state (Busy/DND with expiry).

## Data and doors
- New table `user_presence` (`user_id` primary key, `state`, `status_note`, `status_clear_at`, `last_active_at`, `updated_at`): RLS ENABLE+FORCE, definer-only policy, KEEP row in data-reset.md, `pmis_reset_owner` grant, dual REVOKE lines. One row per user, in place.
- Doors (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): `msg_presence_set(p_state, p_note, p_clear_at)` (your own row only; refuses while the door is off; Busy/DND with an optional expiry; note capped at 140 chars, plain text) and `msg_presence_touch()` (a heartbeat the web app calls on activity while the door is on; updates `last_active_at` and flips automatic Away back to Available when no held state). Reads ride the existing thread-list and member payloads (one joined row per visible user, visibility-filtered: `nobody` reads as no dot and no note, never as "hidden"). No new permission key.

## UI (web; Arabic RTL + English; every brand and dark mode)
- Dots on avatars (8px, theme-aware colors with a shape cue too, not color alone, for accessibility); hover card with the note and, if `show_last_seen`, the localized last-active time.
- Your own presence menu from the top-bar avatar: the four states, the note field with clear-after choices (30m/1h/4h/today/custom), and the visibility choice.
- Realtime: presence changes ride the push/sync contract; dots update without a reload; your own held state survives reloads (server truth).

## Notifications
Presence never notifies. DND's effect on what reaches you belongs to the notifications surface; this surface only carries the state.

## E2E stance
Presence is metadata, not message content: it works for every thread kind, E2E included, and the server learns only that a user is active, never what they do.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. Four states exactly as the owner set them: Available/Busy/Away/DND: **yes**; no custom states.
2. Automatic Away ships ON once the door is on, with its window configurable: **yes**; the door itself is OFF, so nothing tracks until enabled.
3. `show_last_seen` ships OFF: **yes** - the most tracking-adjacent choice stays opt-in.
4. Visibility is per person with an organization default: **yes**; `nobody` is honored as absence of a dot, not a visible "hidden" badge.
5. Status notes are plain text, 140 chars, no mentions, no links: **yes** - notes are presence, not content.
6. Audit: presence changes are **not** audit rows; the setting change is audited like every guarded setting.

## How it would be built (migration number from master)
- One migration: `user_presence` (RLS, KEEP row, dual REVOKEs), the guarded setting + guards, the two doors, the payload extensions; mirror byte-identical.
- Web: avatar dots, the presence menu, hover cards, the heartbeat hook, push/sync handlers; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, own-row-only, expiry sweep, visibility filtering, heartbeat semantics), web tests (dot states, RTL, menu, focus), settings-door test.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
