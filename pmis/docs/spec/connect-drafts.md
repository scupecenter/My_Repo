# Connect drafts (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011) and the M1/M2 stack (2100/2110). A half-written message must never be lost: composer text saves itself per thread, syncs across your devices, and shows in the thread list until you send or clear it.

## What this adds
1. **Per-thread drafts**: the composer saves its text (and staged attachments list) automatically, debounced, to the server; reopening the thread on any device restores it. One draft per person per thread.
2. **List marks**: a thread with a draft shows "مسودة:" / "Draft:" before its preview line in your list.
3. **Lifecycle**: sending clears the draft; clearing the composer by hand clears it; a draft on an archived channel or a thread you left is kept but read-only (shown greyed, restorable if the thread reopens).

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.drafts` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, drafts are device-local only (today's behavior).
- `max_draft_chars` (10000, 100-50000): the saved length cap.
- `save_debounce_ms` (1500, 250-10000): the autosave cadence.

## Data and doors
- New table `message_drafts` (`thread_id`, `user_id`, `body`, `attachment_ids uuid[]`, `updated_at`; primary key `(thread_id, user_id)`): RLS ENABLE+FORCE, definer-only policy, KEEP row in data-reset.md, `pmis_reset_owner` grant, dual REVOKE lines.
- Door (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): `msg_draft_put(p_thread, p_body, p_attachment_ids)` (upsert; empty body deletes the row; refuses while the door is off, over the cap, or by a non-participant; archived/muted refuse to save NEW drafts but keep the old one readable). Draft rows join the thread-list payload for the Draft: mark. No new permission key. Drafts are personal and private: nobody else ever sees them, and they are not audit rows.

## UI (web; Arabic RTL + English; every brand and dark mode)
- Autosave in the composer (debounced, with an offline queue that syncs on reconnect, last write wins per device clock and server echo); the Draft: mark in the list; restoring focuses the composer at the end.
- Keyboard and screen-reader paths complete; empty/loading/error states via `States.tsx`.

## Notifications
None. A draft is not content anyone else has.

## E2E stance
A server-held draft is server-readable content: in E2E threads drafts stay DEVICE-LOCAL only (never synced), stated plainly in the doc and the UI. Non-E2E threads sync normally. The trust-model doc gains one paragraph at build time.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. Server-synced drafts for ordinary threads, device-local for E2E threads: **yes** - the E2E promise covers what you type, not only what you send.
2. One draft per person per thread, including staged attachment references: **yes**.
3. Empty body deletes the row (no empty-draft litter): **yes**.
4. Archived or departed threads keep the draft read-only: **yes** - losing words is worse than greying them.
5. Drafts are never audit rows and never visible to anyone but their writer: **yes**.

## How it would be built (migration number from master)
- One migration: `message_drafts` (RLS, KEEP row, dual REVOKEs), the guarded setting + guards, the door, the payload extension; mirror byte-identical.
- Web: composer autosave + restore, the list mark, the offline queue; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, cap, non-participant, archived semantics, upsert/delete), web tests (restore, RTL, mark, offline sync), settings-door test.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
