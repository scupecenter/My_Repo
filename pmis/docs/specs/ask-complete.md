# Ask complete (9939)

- Master rows: 8447-8653. Carrier: PR #1986. Exact head: recorded in the PR body after push.
- Evidence labels used here and in the PR body, only these three:
  1. Recorded design agreement.
  2. Static code evidence on an exact revision.
  3. Operational acceptance actually verified.
- A failing, neutral or conflicted carrier is design agreement only, never operational acceptance.
- Not closed by this carrier until behavioural evidence exists: PMO decisions through the full flow,
  scheduled review, role/membership aggregation, and operational acceptance of the whole proposal.

## One path, one settings set

- The one integration point is `AskService.answerQuestion` / `AskService.answerConnectThread`.
- Behind it, the one `AiInterface` (`apps/api/src/ask/ai-interface.ts`) is the only caller of
  `AiService.runFeature`: Ask `ask` rides AI `nl_search`, writing rides `draft_text`, summarizing
  rides `summarize`. No parallel answer path, no second provider/key/endpoint/feature switch.
- `ask.features` is the single Ask settings set (switch, tier, caps, citations, answer language,
  extensions, per-surface visibility). `connect.features.ask` remains the Connect surface settings
  (retention, share-to-thread, modules in scope); its switch/cap are governed by `ask.features`
  when the Ask module is present (8080). One settings screen: Settings > Connect > Ask.
- Records are read as the caller through permission-scoped search; a record the asker cannot see
  is never read and never cited. Role and membership scope are enforced by the doors/RLS, and
  visibility is tested behaviourally per surface.

## Visibility acceptance (clear presence on every suitable surface)

Ask itself is off by default. Once on, every surface below is on by default and can be hidden
only in the single Ask settings set (`experience`). Each surface must be visible, understandable,
quickly reachable, and must not cover the work; RTL and accessibility are part of the test.

| Surface | Entry | Behaviour |
|---|---|---|
| Web header | Labelled Ask button with shortcut hint | Anchored panel, `aria-expanded`, Escape closes |
| Command palette | `Ask: {question}` option (Ctrl/Cmd+K) | Opens Ask page with the question |
| Direct shortcut | Ctrl/Cmd+Shift+K (physical key, Arabic layout safe) | Opens the panel with screen context |
| Connect | Conversations tab in the panel + contextual bar | Same engine, thread history as context |
| Reports / Dashboard | Contextual bar "Ask about this screen" | In normal flow above the page, never covering |
| Records | Contextual bar with entity context | Anchors are re-checked as the caller |
| Tables / lists | Contextual bar + selection count | Selection announced via `ask:selection`, capped |
| Centres | Contextual bar on centre screens | Same one experience |
| Mobile | One extended floating Ask entry | Bottom sheet, safe-area padding, one entry only |

## Experience

- Multi-turn conversation with visible context chips (surface/screen/entity/selection/period)
  and visible state chips (engine/period/selection); context can be cleared.
- Clarification instead of guessing: ambiguous count, context-free follow-up, or term-free report
  request returns tappable options and executes nothing.
- One answer bundle on every surface: narrative, table, chart, query/operation plan, preview,
  quick actions, follow-ups, context, state, clarification. Numbers are computed server-side as
  the caller; the client never recomputes.
- Generated queries preview and require confirmation before execution; execution progress and
  the executed result are shown in the same turn.
- Quick actions: follow-up, compare period, break down, digest, report-from-chat, convert to a
  task/issue/decision proposal, save/share conversation, writing, navigate. Extension actions
  appear only while their extension is on.
- Save/share: named user/group shares re-checked at open, expiry/revoke, external token share a
  separate switch off by default.
- Writing: draft/rewrite/summarize/translate, always a human-reviewed draft; Ask never sends,
  publishes or overwrites an original. Voice: transcript stays editable before sending;
  read-aloud of the last answer. Both extensions off by default.
- Feedback (up/down) is audited as `ask_feedback`; questions, clarifications, extensions and
  settings changes are audited (`ask_query`, `ask_clarification`, `ask_extension`,
  `ask_features_update`).

## Data and migrations

- Migration 9939 (`db/sql/9939_ask_complete.sql`, byte-identical Prisma mirror) replaces
  `ask_features()` / `admin_set_ask_features(...)` with writing/voice extensions and the
  `experience` visibility object, registers `ask.features` in `settings_registry`, and adds
  `ask_saved_chats` / `ask_chat_shares` to the data-reset KEEP plan. 9939 sorts after 8080 and
  the 9639-9938 registry migrations, avoiding migration-number conflicts.
- `11986_ask_additions` creates `ask_saved_chats` before altering it, so a fresh database
  applying migrations in lexical order does not fail.

## One Ask door, three interfaces (item 33)

Asking belongs to the one Ask module (`AskService`); the surfaces are
consumption interfaces over that single logical door, declared in
`pmis/apps/api/src/common/ask-door.ts` (`ASK_DOOR_INTERFACES`):

- direct: `POST /ask` (AskController),
- connect: `POST /connect/ask/questions` (Connect surface; queues, then
  answers through the door),
- ai: `POST /ai/ask` (AI record-reader interface; its connect-thread
  door delegates back through the same door).

Both delegating interfaces resolve the door through the one guarded
`loadAskDoor` loader. While the Ask carrier is absent it returns null
and the caller answers with its plain unavailable reason — no interface
invents its own answering path or reaches a model directly.
