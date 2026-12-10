# Ask memory: short multi-turn sessions for the free-form ask (ITEM-ASK-MEMORY)

Status: **design spec**, ready for build. Priority 2 of the Ask approved items (Ahmed 01:20). Builds over the Ask foundation line: #1770 (1661) -> #3791 -> #3798 -> #3799 (9588) -> AI-INT E/F/G. Migration number assigned by Main at build time; the contract label matches it (0.15.9734). The full-settings condition (Ahmed 01:20, confirmed 01:09) applies: one door per capability in Settings, OFF by default, separate control.

Open questions are settled by Ahmed's standing rule (safest, most complete and complete-accurate with full features and settings); every decision is recorded here.

## The gap
Every `POST /ai/ask` call today is independent: `question` plus optional anchor `records`, no context. A follow-up ("and which of those are late?") forces the person to restate everything. This item adds a short, owned, expiring conversation memory so a session of follow-ups works like a conversation.

## The rule (what the person gets)
- With the **ask memory** switch on, the Ask UI can start a session: the first question opens it, each follow-up is answered with the conversation so far in view, and the answer still cites only the records read in its own turn (the citations spec is unchanged).
- A session belongs to its owner. Nobody else lists, reads, continues or deletes it; a delegate, a System Admin, a job - none of them. It is working memory, not a record.
- A session lives 24 hours from its last turn, then the daily sweep removes it. The owner can delete it sooner, one click, no reason.
- Everything the foundation guarantees stays true: the model only ever sees rows the caller can already see (reader: row security, masked fields omitted), every turn is an `ai_calls` row, `external_allowed` off keeps every byte inside the network, and `access: off` kills the whole thing at once.

## Settings and gates (the OFF-by-default condition)
- `ai.config.features.ask_memory` (boolean, default **false**), added to the feature list of 1661/1662/9588 exactly the way `ask` joined in 9588: `ai_cfg()` default widened, `admin_set_ai_config()` `feats` list widened, both patched in place. The Settings > AI page shows the switch; changing it needs the `ai` edit right for all regions, a reason, If-Match, and is audited - no new settings shape anywhere.
- Dependency: `ask_memory` needs `ask`. Saving `ask_memory: true` while `ask` is off is refused at the config door (`422 validation_failed`, path `/features/ask_memory`); turning `ask` off while `ask_memory` is on is refused the same way. Recorded decision: refuse, not auto-cascade - a silent switch of a second capability is never surprising.
- Call gate per turn: signed-in actor, the `ai` view right, `features.ask` and `features.ask_memory` both on, `access` not `off`. `access: read` suffices (ask is read-class; nothing here writes workspace data).

## Data shape (new tables, both door tables)
`ai_ask_sessions`: `id uuid pk`, `user_id uuid not null` (the owner, set from `app_actor()`, never from the request), `title text` (first question, trimmed to 120 characters), `created_at`, `updated_at`, `expires_at timestamptz` (`now() + 24 hours`, refreshed on every new turn). CHECK `expires_at > created_at`.

`ai_ask_turns`: `id uuid pk`, `session_id uuid not null references ai_ask_sessions ON DELETE CASCADE`, `seq integer not null` (1..50, unique per session), `question text not null` (the 2000-character ask limit), `answer text not null` (the rendered answer, redact[] applied before storage, cap 20000 characters), `sources jsonb not null default '[]'` (the `{entity, id, display}` list of the turn, for the UI's per-turn citations), `call_id uuid references ai_calls(id)` (the turn's audit row), `created_at`.

Both tables: `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, one definer-only policy each (`FOR ALL TO pmis_definer USING (true) WITH CHECK (true)`, sham_definer variant per the rename, guarded role names per the 9157 pattern). `data_reset_plan()` patched in place (0361/0621/1181 anchor pattern): both tables are wiped on reset - session memory is personal working data, not configuration (KEEP does not apply). `pmis_reset_owner` gets SELECT + DELETE on both. `app_grants.sql` gains the dual REVOKE (`sham_app, pmis_app`): `REVOKE ALL ON ai_ask_sessions, ai_ask_turns FROM sham_app, pmis_app;` with the comment naming the doors below. `data-reset.md` gains the row.

Recorded decision: turn text is stored in `ai_ask_turns` regardless of `keep_text`. `keep_text` governs the *audit* copy (`ai_calls.prompt_text/response_text`); the turns table is the feature's working memory, bounded by the 24-hour expiry, the 50-turn cap and the redact[] list, and it vanishes on reset. Storing answers is what the feature *is*; the bounds are what make it safe.

## Doors (functions; the app role holds no table grant)
- `ai_ask_session_create() -> jsonb` (id, title later from the first turn): actor required, gates checked, inserts the row for `app_actor()`.
- `ai_ask_session_list() -> jsonb` (mine, newest first, at most 20, expired ones excluded).
- `ai_ask_session_get(p_id uuid) -> jsonb` (the session plus its turns in seq order). In-body owner check: `user_id = app_actor()`, else 404-shaped refusal (`not_found`; recorded decision: 404 not 403, so existence is not leaked - same stance as hidden records elsewhere).
- `ai_ask_session_delete(p_id uuid) -> void` (owner check as above; no reason needed - personal working data, like a draft).
- `ai_ask_turn_append(p_session_id uuid, p_question text, p_answer text, p_sources jsonb, p_call_id uuid) -> integer` (owner check, session not expired, seq < 50 else `422 too_many`; refreshes `expires_at`; returns the new seq). Called by the API only, inside the ask flow's transaction.
- `ai_ask_memory_tick()` joins the daily sweep next to `ai_retention_tick()` (1662 pattern): deletes expired sessions (CASCADE takes the turns), returns the count; `job_registry` gains `ai_ask_memory` (daily, on by default, never deleted, switchable in Settings like every tick). Runs as the definer with no actor.

## API and contract (additive; label = migration number)
- `POST /ai/ask` body gains one optional field: `session_id` (uuid). Without it: exactly today's stateless behaviour. With it: owner and expiry verified through the doors, the last 10 turns (trimmed to a 6000-character memory budget, oldest dropped first) are prepended to the prompt as `Conversation so far:` lines, the turn is appended on success, and the answer shape is unchanged (`{id, text, sources}` - sources of this turn only).
- New endpoints: `POST /ai/ask/sessions` (create), `GET /ai/ask/sessions` (list mine), `GET /ai/ask/sessions/{session_id}` (the turns), `DELETE /ai/ask/sessions/{session_id}` (mine). Operation ids `createAskSession`, `listAskSessions`, `getAskSession`, `deleteAskSession`. No region scope on any of them: a session is the caller's, region-independent (recorded decision: the records read inside each turn still pass the reader's own region and visibility gates at read time, so a follow-up can never widen anything).
- Contract-visible change, so: Versions-list bullet in openapi.yaml (inserted after the last `    - 0.` line), the new paths and schemas with the `0.15.9734` label equal to the migration number, the Arabic fragment in `docs/changelog-fragments/`, schema.d.ts regenerated (PR delta only), HANDOVER row per the standing rules.
- New 422 codes: none beyond the existing set (`too_many` exists; `validation_failed` for the config dependency refusal). New 404s behave like any hidden record.

## Caps and budgets (recorded decisions)
- 50 turns per session (`too_many` past it; the UI offers "start a new session").
- 20 live sessions per user: the 21st create expires the caller's oldest session (recorded decision: the caller's own oldest, never an error - starting a conversation never fails because old ones linger).
- Memory prompt budget: last 10 turns, 6000 characters, oldest dropped first; the record cap of the reader is unchanged and applies per turn.
- `per_user_daily` and `global_daily` of 1661 count every turn as the call it is; no new budget.

## Audit and privacy
- Every turn's model call is an `ai_calls` row with feature `ask` (the feature CHECK already includes it; no change) and the turn row points back to it via `call_id`. Byte counts as today. With `keep_text` off the audit holds no text; the working memory holds it for 24 hours at most, redact[] applied.
- The redact[] list of 1661 is applied to question and answer before they are stored in `ai_ask_turns`, the same pass the client applies before a call.
- No session row ever names another user; the list and get doors filter by `app_actor()` in the function body, not by a client parameter.

## Web
- Ask panel: "New session" affordance when `features.ask_memory` is on (the public part of `ai_state()` already exposes feature flags to every signed-in user); the session list under it; a follow-up box inside an open session; per-turn citations as today; delete per session. Off switch: the whole session UI hides, and stateless ask stays exactly as today.
- i18n en/ar entries for the new strings; mocks for the new endpoints; tests next to `AiSettings.test.tsx` and the ask page tests.

## Tests
- API: session create/continue/list/get/delete happy path; owner isolation (a second user gets 404 on get/continue/delete); expired session refused; 51st turn `too_many`; 21st session expires the oldest; config dependency refusal (`ask_memory` without `ask` and the reverse); every turn writes exactly one `ai_calls` row; redact[] applied in stored turns.
- DB security case (tests/db-security, F/G pattern): the two tables carry ENABLE+FORCE RLS and definer-only policies; the app role holds no grant; the owner check holds with a forged `user_id` in the body; the sweep deletes the expired.
- Web: session flow with mocks; the switch off hides the session UI.

## Build notes
- One migration (number from Main), prisma migration and db/sql mirror byte-identical; `ai_cfg()` and `admin_set_ai_config()` rebuilt from their live text with only the `ask_memory` lines added (never a rebuild from an old base; 9610's force-RLS stance preserved).
- Stacked on #3799's head (the ask line); if the line moves, rebase, never merge the foundation in sideways.
- CI gates that apply on sight: the db-grants checker (new tables land in the F5 inventory review), the RLS coverage gate, the contract lint.
