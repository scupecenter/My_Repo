# Connect Ask UX (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Grounded in the owner decision of 2026-12-02 (N-140, مساعد الاستعلام): a read-only query assistant over project data, permission-respecting, audited, "very important for reports and data analysis", built in full with everything off by default. Stacked on the messaging base (0010/0011) and the M1/M2 stack (2100/2110). This design is the Ask surface: where it lives, how a question flows, and how answers stay honest.

## What this adds
1. **Ask in the top bar**: "اسأل" / "Ask" sits beside Connect's bell; it opens a panel (not a page) where you ask in Arabic or English about the system's data: "كم بلاغاً مفتوحاً في مشروع الواحة؟" / "open incidents in Al Waha?" The panel is a conversation: follow-ups keep context.
2. **Permission-scoped answers**: the assistant reads exactly what the asker can read - the same effective-access union as `GET /me` and the register list engine, with the asker's region scope. A question outside your access gets a plain "لا تملك صلاحية الاطلاع على هذه البيانات" / "you don't have View on this data", never a hint of what exists.
3. **Cited answers**: every answer carries its sources as links into the system (the register rows, the dashboard, the report), each link opening the real screen with the asker's own access. No citation, no claim: numbers without a source row are not stated.
4. **Ask threads**: conversations save per person (list, reopen, delete); an answer can start a Connect thread or be pasted into one (the panel's "share to thread" action, with the citations attached as links).

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.ask` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, no Ask entry shows and no question is processed.
- `daily_questions_per_user` (100, 1-1000): the per-person cap.
- `conversation_retention_days` (90, 1-365): how long Ask threads are kept; the sweep deletes older ones.
- `allow_share_to_thread` (true): whether answers may be shared into Connect threads.
- `modules_in_scope` (all modules with a register): which registers the assistant may read; a module drops out by removing it here, never by hiding failures.

## Data and doors
- New table `ask_threads` (`id`, `user_id`, `title`, `created_at`, `last_message_at`) and `ask_messages` (`id`, `thread_id`, `role` (question/answer), `body`, `citations jsonb`, `created_at`): both RLS ENABLE+FORCE, definer-only policies, KEEP rows in data-reset.md, `pmis_reset_owner` grants, dual REVOKE lines. Per-person, private: nobody else reads your Ask threads.
- Doors (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): `ask_ask(p_thread, p_question)` (queues the question; refuses while the door is off, over the daily cap, or past the scope), `ask_thread_list()`, `ask_thread_drop(p_thread)`. The answering engine (N-140 phases A-C) reads through the register list engine AS the asker: no SECURITY DEFINER read of content rows, no permission widening anywhere. Audit: every question and every answer is an audit row (`ask_question`, `ask_answer`) with the citations, per the owner decision that the assistant is audited. No new permission key (View on a module is the scope).

## UI (web; Arabic RTL + English; every brand and dark mode)
- Top-bar Ask button with the panel on the inline end side; the conversation (questions start-aligned, answers end-aligned in each direction), a citation chip under each answer, follow-up input, the share-to-thread action.
- The conversation list ("محادثات اسأل" / "Ask conversations") with delete; the daily-cap and off states via `States.tsx`; skeleton while the answer runs.
- Keyboard and screen-reader paths complete (roving tab index, Arabic-aware names, citation chips reachable); numbers and dates localized (Arabic-Indic where the locale wants them).

## Notifications
None of their own. An answer waits in the panel; long answers land as a Connect message to yourself only if `allow_share_to_thread` is on and you asked for it.

## E2E stance
Ask reads the SYSTEM's data (registers, reports), never message content: it works unchanged beside E2E threads and learns nothing from them. Sharing an answer into an E2E thread encrypts it on the device like any message.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. Read-only, always: **yes** - Ask answers; it never writes, triggers, or changes anything (owner decision of 2026-12-02).
2. Permission scope is the asker's own effective access, region-scoped, with an explicit no-access answer: **yes** (owner decision).
3. Every answer is cited from real rows and every question and answer audited: **yes** (owner decision).
4. A panel conversation, not a separate page: **yes** - Ask lives where the work is.
5. Numbers without a source row are not stated: **yes** - honesty over fluency.
6. Retention sweeps old Ask threads on a setting: **yes**; deletion is also manual per thread.

## How it would be built (migration number from master)
- One migration for this surface: `ask_threads`, `ask_messages` (RLS, KEEP rows, dual REVOKEs), the guarded setting + guards, the three doors, the audit kinds; mirror byte-identical. (The N-140 engine phases land as their own PRs per the owner decision.)
- API: the question queue and the answer writer (engine callback writes `ask_messages` with citations).
- Web: the top-bar button and panel, conversation list, citation chips, share-to-thread; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, cap, per-person privacy, retention sweep), permission-scope tests (a question over a no-View module answers no-access), citation-shape tests, web tests (panel RTL, chips, keyboard), settings-door test.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
