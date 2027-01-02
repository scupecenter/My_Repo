# AI write through the link (spec-first; nothing built, no activation)

Status: **built in migration 2020; owner decision 2027-01-02 (#1775): the AI proposes a draft and a human approves — approval is always required for every scope and no setting can switch it off** (migration 202701021330 locks this in the database door, the gate and stored config; the section "As built" at the end lists what was built). Asked 2026-12-02. The AI link may include WRITE as well as read, with settings sufficient to guarantee protection and lock; switching anything on is admin-only. **The default is off: no read and no write.** Stacked on the AI foundation (migration 1661, `docs/spec/ai-foundation.md`): it reuses `ai.config` and its access mode, the Settings > AI page, the kill switch, the daily caps and the `ai_calls` audit.

## What "write" means here
The model never writes. As with the read side, the model only *proposes*: a write is a structured request (action kind + payload) that the API validates and executes through the **existing audited doors** of the module it touches (the same functions a person clicking the button would call), as the calling user, with that user's own rights. Row security, workflow rules and validations apply exactly as if the person had done it by hand. If the user's right or a rule refuses, the write is refused.

## Rules
1. **Off by default; write needs read.** The foundation access mode is `off` (no read, no write; the default), `read` or `read_write`. Writes work only in mode `read_write`, which includes read; the admin chooses the mode in Settings (admin-only: `ai` edit, all regions, reason, step-up and If-Match), and every mode change writes an audit row. Each write scope (below) is off individually too, with the same admin door.
2. **Separate write token per scope.** A write-capable connection uses its own provider key, stored per scope (encrypted, write-only, same envelope as the read key). A scope without its own key cannot write, even if the read key exists.
3. **Per-action scopes.** Writes are grouped into closed scopes, each its own switch and token, for example: `draft_records` (create or edit register/task fields the user could edit), `comments` (post a comment as the user), `status_moves` (submit a workflow action the user holds), `documents` (attach a generated document). The list is fixed in code; admins only switch scopes on or off. No scope ever covers permissions, roles, grants, assignments, settings, security or lock keys: **the link can never change security or permissions**, by design, with no switch to allow it.
4. **Kill switch and lock.** Setting the access mode back to `off` stops reads and writes at once. A separate `write_enabled` switch stops only writes instantly. Both are one click in Settings > AI and audited.
5. **Audit of every write.** Each write request is one audit row: who, scope, action kind, target, the proposed payload, the result (executed, refused, dry-run), and the model's text. Nothing is written without a row.
6. **Rate limit.** Writes count toward the daily caps of the foundation, plus a separate, stricter daily write cap per person and global.
7. **Dry-run / approval step.** Every write runs as a dry-run first: the API validates the payload against the target door and returns what *would* change, without changing it. Risky writes (anything that moves a workflow state, touches money, stock or dates, or writes more than one record) stay proposals until a person with the right clicks approve; the approval is recorded with the write. Admin can mark a scope "approval always required".
8. **No silent retries, no background writes.** Writes happen only inside a user's request, one at a time, idempotent by a client id like the field outbox.

## How it would be built (after the owner answers)
- `ai.config` gains `write: {enabled, scopes: {<scope>: {enabled, approval_required}}, per_user_daily_writes, global_daily_writes}` — same guarded door, no new setting key. Writes execute only while the access mode is `read_write`.
- One write token per scope: rows beside `ai_provider` (scope, key_enc) — **owner question**.
- Write requests and their approvals: one audit table beside `ai_calls` — **owner question**.
- The execution path calls only existing `*_submit` / `admin_*`-style doors; no new bypass, no SECURITY DEFINER shortcut, no permission change.

## Owner questions — answered 2027-01-02 (#1775)
The owner decided: AI proposes a draft, a human approves, always (can_execute=false, HITL). The recommended defaults below are the built form; approval-always-required is locked, not relaxable.
1. A table `ai_write_keys` (one encrypted write token per scope; RLS door table, KEEP in reset, pmis_reset_owner grant). Recommended: yes.
2. A table `ai_write_requests` (the write audit: who, scope, action, target, payload, dry-run result, approval, outcome; RLS door table, KEEP, pmis_reset_owner). Recommended: yes.
3. A new permission key `ai.write`, held by no role by default, for requesting a write (instead of the module `ai` edit right, which administers the settings). Recommended: yes.
4. Which scopes exist: draft_records, comments, status_moves, documents, each switched off individually by default. Recommended: all four.
5. Approval always required for every scope; an admin may **not** relax a scope. Decided 2027-01-02 and locked by migration 202701021330.

## As built (migration 2020)
- Right: `ai.write` is the grant (module `ai`, action `create`) in the permission catalogue, held by no role by default; the settings stay `ai.edit`.
- `ai.config.write` is changed only by `admin_set_ai_write_config`; `admin_set_ai_config` keeps the stored block. Write needs mode `read_write`, the write switch, the scope switch and a token for the scope. A status move always needs the approval, whatever the scope flag says.
- The token of a scope is the key used for the model call that drafts a proposal of that scope (local or external provider through the same abstraction, locks and endpoint rules). The read key is not used for writes.
- The model returns one request of a closed kind: `record_create`, `comment_record`, `comment_task`, `record_transition` (submit, review), `task_transition` (start, submit), `task_document` (a text document into a task slot). Anything else, or a target outside the record the request was made on, is refused. No kind reaches permissions, roles, settings, security or locks, and approve, reject, void and lock transitions are not offered.
- The prompt holds the instruction and the ids the person gave, no workspace rows, so a proposal has no row sources; the dry-run names the target and says what would change. Masking is therefore not needed on the write prompt; the stored instruction text is kept only while `keep_text` is on.
- Dry-run: the payload is validated and the target is read as the caller; the service is not run. Approval: the person who asked settles the proposal (approve runs it once, as that person, through the existing service inside a savepoint; reject closes it); a refusal is stored as failed with its reason. Optional `second_approver` switch (off by default): another holder of `ai.write` must confirm first; it still runs as the asker. A proposal older than a day is refused.
- Audit: `ai_write_requests` plus audit_log rows for proposal, second approval, approval or rejection and outcome. The daily retention sweep also deletes settled requests older than `retention_days`.
- Not built: editing an existing record, more than one record per request, and anything that moves money, stock or dates beyond the listed kinds.
