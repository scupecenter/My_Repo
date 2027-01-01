# Connect chat search (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011), the M1/M2 stack (2100/2110), the FT-10 follower (4256/8056), and the adopted E2E trust model (2026-12-10). Connect Chat is the internal communication hub; this is finding any message you may read, in any of your threads, by its text, its sender, its date or what it carried.

## What this adds
1. **One search box on the Connect Chat surface** (top of the thread list, plus a per-thread box in the thread header) that finds messages by their normalised text: the same Arabic-aware folding as the global search (`search_norm`, 0099), exact matching first and the trigram fuzzy pass as the typo-tolerant second pass (N-090 pattern), with highlight ranges on the hit.
2. **Filters that compose**: in a thread (a channel, a group or a person), from a person, in a date range, and "has" filters (attachment, record link, voice note). Every filter is optional; the box alone searches everything the caller may read.
3. **Jump to context**: opening a hit lands on the message inside its thread with the surrounding messages loaded and the hit marked; the thread keeps its place when you go back.
4. **Visibility is the thread's own**: a message matches only when the caller is a current participant of its thread (`msg_is_participant`); leaving a channel ends finding its messages, exactly like reading them. No 403s: threads out of reach simply never match.

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.search` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off the boxes do not show and the door refuses.
- `fuzzy` (true): the typo-tolerant second pass (trigram). Off = exact only.
- `max_results` (20, 5-100): the page size; older hits page with a cursor.
- `min_query_length` (2, 1-10): below it the box asks for more letters, never a server round-trip.
- `search_archived_channels` (true): whether archived channels' history still matches for their members.

## Data and doors
- No new table. The search reads the existing message store through one door `msg_search_json(p_query text, p_filters jsonb, p_cursor text, p_limit integer)` (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): refuses while the door is off; filters by participation first, then text; returns the hits (message, thread, sender, time, highlight ranges, has-flags) plus the next cursor, ordered newest first. The filters object is validated key by key; an unknown key is a 422, not silently dropped.
- Rate limited per user (the search doors pattern); no new permission key.
- Index: the messages table gains a generated normalised-body column with a trigram GIN index only if the measuring migration shows the plain scan missing its budget on the reference data size; recorded in the build PR either way.

## UI (web; Arabic RTL + English; every brand and dark mode)
- The box lives in the Connect Chat header strip; results list under it as message cards (sender, thread name, time, the hit line with the highlight), opening the thread at the message. Filter chips autocomplete (thread names, people by name + company ID per the Connect display setting).
- Keyboard-first: `/` focuses the box, arrows move, Enter opens, Escape returns; the list keeps a roving tab index with Arabic-aware accessible names.
- Empty (no hits), loading, no-permission (door off) and error states use the shared `States.tsx`; a fuzzy pass is marked "نتائج تقريبية" / "Approximate results" as the global search marks fuzzy.

## E2E stance
Per the adopted trust model: the server cannot search E2E content. The door skips E2E threads entirely, and the box says so once ("المحادثات المشفّرة طرف-لطرف لا يبحث فيها الخادم" / "End-to-end threads are not searched by the server"); the device-local index that covers them is part of the E2E build, not of this surface.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. Scope: the caller's own threads only - **yes**; no admin "search everyone's chat" door exists or is planned (the server reads under participation, never above it).
2. Fuzzy second pass: **on** by default (`fuzzy`), matching the global search's behaviour.
3. Searching message edits: the **current text** matches; old versions (message_versions) never match (they are history, not content in force).
4. Deleted (tombstoned) messages never match: **yes**.
5. Voice notes and attachments match by their **names/captions**, not by transcribed content (transcription is a follow-up spec).
6. Audit: individual searches are **not** audit rows; the setting change is audited like every guarded setting.

## How it would be built (migration number from master)
- One migration: the guarded setting + guards, `msg_search_json`, the optional normalised-column + GIN index per the measurement note; mirror byte-identical; dual REVOKEs where a revoke is written.
- Web: the header search box, filter chips, result cards, jump-to-context routing, palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, participation, filters compose, cursor paging, fuzzy marks, tombstone/left-channel exclusion), web tests (RTL, keyboard, highlight rendering), settings-door test.

## As built
Nothing. Design only; the door is OFF and no code exists yet.
