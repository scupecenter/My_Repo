# AI foundation (spec)

Status: design only (this PR changes no code). The build follows this document in its own PR stack. Everything here is **off by default**. With the master switch off the product behaves exactly as today and makes no network call.

Estimates are marked "estimate". Everything else is a rule the build must keep.

## 1. Purpose and limits

A System Admin can connect one language model, local or external, and switch on small assistant features. The model is an adviser: it drafts, summarises and translates text, and turns a question into the filters the screen already has. A person always reads and clicks before anything is saved.

Not in this version: any write by the model, tool calls, auto approval, auto edit, background agents, embeddings or vector search, training on company data, a chat that can reach other systems.

## 2. Rules that cannot be bent

1. Off by default at every level: master switch, each provider, each feature, each role.
2. Server side only. The browser never talks to a model and never sees an endpoint or a key.
3. As the user. The API builds the prompt from rows the signed-in person can already read (row security and permission checks run as for any read). The model never gets more than that person could open on screen.
4. No write path. The model output is text or a validated filter. It is never executed, never stored on a record without a person pressing Save, never used as SQL, a URL or a command.
5. Admin only. Settings are System Admin only. Use of a feature needs the `ai.use` permission, off for every role in the grid until an admin ticks it.
6. Nothing secret in logs. API keys are never returned, logged or audited in clear. Prompts and answers are not stored unless an admin ticks "keep a copy for audit".
7. Failure never blocks work. A model that is slow, down or refusing shows "assistant not available" and the screen works as before.
8. Reuse, never duplicate: the `ui.features` settings pattern, the outbound-destination secret handling and audit pattern, the export-lock style kill switch, the rate-limit helper, the existing search filters and reports.
9. EXECUTE grants only on the settings doors, to `pmis_definer`. Any other grant needs the owner's yes first.

## 3. Connection and provider adapters

One internal interface `AiProvider { complete(req): Promise<AiResult>; health(): Promise<AiHealth> }`. No vendor SDK is added (new production dependencies must pass the licence allow-list in `docs/ops/licenses.md`); each adapter is a plain HTTPS client written in the API.

| Adapter | Talks to | Notes |
|---|---|---|
| `openai_compatible` | Ollama, vLLM, llama.cpp server, LM Studio, LiteLLM, and any hosted service that copies the OpenAI chat API | The main adapter. Path `/v1/chat/completions`, optional bearer key. Covers local and most external models. |
| `azure_openai` | Azure OpenAI deployment | Deployment name and API version fields instead of a model name. |
| `anthropic` | Anthropic messages API | Own request and response mapping. |
| `fake` | In process test double | Test and CI only. Not selectable in production (refused unless `NODE_ENV=test`). |

An adapter maps the common request `{ system, messages[], max_tokens, temperature, timeout_ms }` to its API and maps the answer to `{ text, tokens_in, tokens_out, model, finish }`. Unknown fields in a response are ignored. A response over the byte cap is cut and marked truncated.

### Endpoint rule (important)
The outbound webhook engine refuses private addresses (`isBlockedAddress` in `integrations/outbound.service.ts`). A local model on the company network sits on a private address, so the AI client has **its own** rule and does not reuse that one:
- `local` provider: the admin must type the host explicitly and tick "this server is inside our network". Allowed: private, loopback and link-local addresses, `http` or `https`. Redirects are never followed. The host is resolved at call time and compared with the saved host (guards against a changed DNS answer to a cloud metadata address 169.254.0.0/16, which stays blocked in every mode).
- `external` provider: `https` only, public addresses only (the outbound engine rule), no redirects.
- A change of host, mode or key needs the reason dialog, a step-up as the other security settings do, and writes an audit row.

## 4. Settings (Settings > AI, System Admin, EN and AR with hover hints)

Stored as the `ai` section of `ui.features` (validated in the database functions `ui_features_seed()` and `ui_features_validate()`, patched in place and idempotently, owner and grants restored to `pmis_definer`). The secret is not in this JSON (section 4.2).

### 4.1 Fields
| Field | Default | Rule |
|---|---|---|
| `enabled` (master switch) | false | Off = no call, no menu entry, `ai.use` has no effect. |
| `mode` | `none` | `none`, `local`, `external`. A banner on every AI screen shows the active mode. |
| `provider` | `openai_compatible` | One of the adapters above. |
| `endpoint` | empty | URL, 8 to 300 chars, rules in section 3. |
| `model` | empty | 1 to 100 chars, `[A-Za-z0-9._:/-]`. |
| `api_version`, `deployment` | empty | Azure only. |
| `timeout_ms` | 30000 | 2000 to 120000. |
| `max_tokens` | 1024 | 64 to 4096. |
| `max_input_chars` | 12000 | 500 to 60000. Longer input is refused, not cut silently. |
| `daily_cap_user` | 30 | Calls per person per day, 1 to 1000. |
| `daily_cap_total` | 1000 | Calls per day for everyone, 1 to 100000. |
| `concurrency` | 2 | Calls in flight, 1 to 16. Over it: "busy", no queue. |
| `features` | all false | Map of feature key to bool (section 5). One switch each. |
| `allow_personal_fields` | false | If false, phone, personal id, email and staff id fields are removed before sending (section 6). |
| `keep_copy` | false | If true, prompt and answer are kept in `ai_calls.detail` for audit, with `keep_days` 1 to 365 (default 30). |
| `disclaimer_en`, `disclaimer_ar` | built-in text | Label shown under every generated text, editable, 0 to 300 chars. |
| `kill` | false | Section 8. |

Unknown keys are refused (`/sections/ai/<key>`), types and ranges are checked in the database function, errors use the same `FieldErr` paths as the other sections. Saving needs `admin.settings` edit, a reason, If-Match, and an audit row `ai_settings_update` with the changed keys (never values of secrets).

### 4.2 The key
Stored encrypted the same way the outbound destination secret is (same helper, same key source). Write-only: the page shows "key saved" and a "replace key" button, never the value. A System Admin cannot read it back. Replace and remove write audit rows. Local models that need no key leave it empty.

### 4.3 Test connection
Button "Test": the API sends a fixed 5-word prompt, shows model name, latency and whether the answer came back. No company data is sent. Result is audited as `ai_test` with status and latency only. Limited to 10 a hour.

### 4.4 Page layout
Sections: Connection (mode, provider, endpoint, model, key, test), Limits, Features, Privacy (personal fields, keep copy, disclaimer), Use (last 30 days: calls, errors, tokens, per feature, per person for admins), Kill switch. Every control has a hover hint in EN and AR. Switching `mode` to `external` shows a plain warning: "Text of the records people use with the assistant will be sent to the provider you named."

## 5. Features (each its own switch, all off)

| Key | What it does | Input sent | Output |
|---|---|---|---|
| `translate` | Arabic to English and English to Arabic for a note, comment or description the person selects | that text only | editable box, copy button |
| `draft` | Draft a weekly site status or a short report summary from the same data the existing draft endpoint assembles | the assembled draft facts | editable box, never saved by itself |
| `summarise` | Summary of one comment thread, one daily plan, or the audit trail of one record | the rows the person can open | text under the item |
| `ask` | Question to filters: "permits ending next month in region X" becomes the existing filter parameters of a register or site list | the question and the list of filter names | a filter object, validated, shown as chips the person can edit, then applied through the normal list route |
| `suggest_dq` | Data-quality suggestions for one import or one register page (likely duplicates, column mapping) | headers and a capped sample | suggestions list, nothing applied automatically |

Document reading (PDF and photo field extraction) is a later feature that needs a vision model and is not in this spec.

Each feature has a fixed prompt template in code (not editable in the UI, versioned in a constant, with the template id in `ai_calls`). User text goes in a delimited block labelled as data. The system prompt tells the model to treat that block as untrusted content and to answer only with the requested format.

## 6. Data that may leave, and what never does

Sent: only the text of what the person selected or opened, after the filters below.
Removed before sending, always: password hashes, tokens, secrets, MFA data, files and photos (no binary leaves), audit rows of other people, security log rows, anything from `admin.*` and `security.*` pages.
Removed unless `allow_personal_fields`: phone, email, personal id numbers, staff id and home address fields (the fields flagged personal in the field catalogue and the staff registry columns).
A record the person cannot open is never read for a prompt, and a list used for `ask` is only the filter names, not data.
Output handling: plain text only, length capped, control characters removed, rendered as text (never HTML or markdown links followed). For `ask` the model returns JSON that is parsed, every key checked against the filter allow-list of that list, values type checked, anything else dropped.

## 7. Security model

- Permissions: `ai.use` (view level, default off for every role in the grid), `ai.admin` (System Admin only, covers Settings > AI, usage and the test button). A guest account never has `ai.use`. API tokens never reach AI routes (outside every token scope).
- Routes (all POST except usage, all behind `ai.use` or `ai.admin`, CSRF as other writes): `POST /ai/translate`, `/ai/draft`, `/ai/summarise`, `/ai/ask`, `/ai/suggest-dq`, `GET/PUT /settings/ai`, `PUT /settings/ai/key`, `POST /settings/ai/test`, `GET /settings/ai/usage`, `PUT /settings/ai/kill`. Rate limit per person and per route on top of the daily caps.
- Prompt injection: record text can carry instructions. The model has no tools and no write path, so the worst result is a wrong draft. Mitigations: delimited data block, fixed system prompt, plain-text-only output, JSON validation for `ask`, a label "generated, check before use" on every answer.
- Step-up: changing mode, endpoint, key or the kill switch needs the same step-up as other security settings.
- Egress: only the configured host is called. No redirect, no other URL, no proxy from user input. TLS verification is always on for `external`; for `local` with `https`, an admin may pin a certificate fingerprint (optional field `pin_sha256`).
- Secrets and personal data never reach the log line of a call, the audit row, the error text returned to the browser or `ai_calls` (unless `keep_copy` is on, and then only in `detail`, which only `ai.admin` can read and which is deleted after `keep_days`).
- Errors returned to the browser are fixed codes (`ai_disabled`, `ai_off_for_role`, `ai_busy`, `ai_cap_reached`, `ai_unavailable`, `ai_input_too_long`, `ai_refused`), never the provider message.
- Third party risk (external mode): the page states plainly that data goes to the named provider; the admin takes the decision, and the audit row records who enabled it and when.

## 8. Kill switch and removal

- `kill`: one toggle on the page and one `PUT /settings/ai/kill`. While on, every AI route answers 403 `ai_disabled` before any other work, in the same style as the export lock (a guard on the route family, no database read for the model). It works even if the settings JSON is otherwise invalid. Toggling is audited and notifies System Admins.
- Master switch off does the same and also hides every AI control.
- A background guard turns `enabled` off if the provider returns authentication errors 20 times in a row (so a revoked key does not keep hammering), and notifies System Admins.
- Removal path: (1) turn the master switch off, (2) press "Remove key" (deletes the stored secret), (3) press "Delete AI history" (deletes `ai_calls` rows and their detail after a reason and step-up, audited without contents), (4) optional: a documented down migration drops `ai_calls` and removes the `ai` section and the two permissions; nothing else in the product depends on them. No customer data is ever changed by the feature, so nothing needs restoring.

## 9. Data model (needs the owner's yes before build)

One new table `ai_calls` (LOG, append only, KEEP in `data_reset_plan()` as the other logs, row in `docs/ops/data-reset.md`):
`id`, `at`, `user_id`, `feature`, `template_id`, `provider`, `model`, `mode`, `status` (ok, refused, error, capped, busy), `ms`, `tokens_in`, `tokens_out`, `input_chars`, `output_chars`, `detail jsonb null` (only when `keep_copy`), `purge_after`.
- RLS on, definer-only writes through one door `ai_call_record(...)`; people read none of it. `ai.admin` reads through `ai_usage_json(days)` which returns counts per day, feature and person, never `detail`, plus `ai_call_detail_json(id)` for audit with step-up when `keep_copy` was on.
- Daily cap counters are counted from this table (no second counter table).
- Purge: the daily job deletes rows with `detail` after `purge_after` (the detail only; the counted row stays for usage, deleted after 400 days).
- EXECUTE only for the settings and usage doors, granted to `pmis_definer`. No other grant.
- New permissions `ai.use` (off in the grid for all roles), `ai.admin` (System Admin). Added to the permission catalogue with EN and AR names and hints. A migration test checks that no role has `ai.use` after upgrade.
- Migration number: take the next free one above every open PR head at push time (re-scan then). The mirror in `db/sql` has the same number and name, byte identical.

## 10. Limits (summary)
Per person per day, per day in total, concurrent calls, input size, output size, timeout, 10 test calls an hour, 20 settings writes an hour. Over a limit: a fixed error code and a short message; never a silent retry; never a queue. All limits are Settings values with the ranges in 4.1.

## 11. Web screens
- Settings > AI (admin) as in 4.4.
- A small "Assistant" button where a feature applies: next to a text box (translate, draft), on a comment thread (summarise), on list filter bars (ask), on the import screen (suggest). It appears only when the master switch, the feature switch and `ai.use` are all on. A generated answer opens in a panel with the mode label, the disclaimer, a Copy button and an "Insert into the box" button for editable fields. Nothing is inserted without that click.
- EN and AR for all text, RTL checked, phone layout checked, hover hints on every control, keyboard reachable.

## 12. Test plan
API (PostgreSQL in CI, with the `fake` adapter and a small local HTTP stub server):
1. Off by default: fresh database has `enabled=false`, no role has `ai.use`; every AI route answers 403; the stub server receives zero calls.
2. Rights: a person without `ai.use`, a guest, an API token each get 403; a person with `ai.use` cannot read a record they cannot open (summarise on a hidden thread returns 404, stub receives nothing).
3. Prompt content: assert the exact text sent for each feature; personal fields absent by default and present only when allowed; no file bytes, no secret columns, no audit rows of others.
4. Endpoint rules: local allows private host only when ticked; external refuses private, loopback, link-local, metadata address; redirect not followed; DNS answer change refused.
5. Output safety: HTML and control characters stripped; `ask` JSON with an unknown key, wrong type or a SQL-looking value is dropped; over-length output cut and flagged.
6. Limits: per-user cap, total cap, concurrency, input size, timeout, rate limit; fixed error codes.
7. Secrets: the key never appears in any response, log line, audit row or `ai_calls`; replace and remove audited; the test button sends no company data.
8. Kill switch and auto-off: kill answers 403 first even with invalid settings; 20 auth failures switch it off and notify.
9. Failure: provider timeout, 500, malformed JSON and empty answer each give `ai_unavailable` and leave the page usable.
10. Audit: each settings change, key change, mode change, test, kill and purge writes a row without secrets.
11. Migration: idempotent re-run, definer owner, EXECUTE only to `pmis_definer`, mirror byte identical, `data_reset_plan()` lists `ai_calls`.
Web (vitest + msw): switches and hints EN/AR, warning on external mode, key never shown, buttons hidden unless all three conditions hold, panel shows label and disclaimer, Insert needs a click, filter chips editable and validated, busy and cap messages.
Axe and phone layout for the settings page and the panel. Parity test for i18n keys.
Not testable in CI: real provider quality and Arabic quality. A manual checklist (10 sample Arabic and English prompts per feature against the chosen model) goes in `docs/ops/ai-checklist.md` and is run by the admin before enabling a feature.

## 13. PR stack (estimate: 6 PRs, each stacked on the previous)
1. Settings section, migration (`ai_calls`, permissions), admin page, kill switch, audit, EN/AR. Master off.
2. Provider interface, adapters (`openai_compatible`, `azure_openai`, `anthropic`, `fake`), endpoint rules, key store, test button, usage page.
3. Request pipeline: limits, redaction, prompt builder, output cleaning, `ai_calls` writes, purge job.
4. `translate` and `draft` with the Assistant panel.
5. `summarise`.
6. `ask` and `suggest_dq`.
Each PR carries its part of the test plan, an Arabic changelog fragment and updates this document where a choice changed.

## 14. Open choices for the owner
1. Is `external` mode allowed at all (his employer currently forbids AI features)? The build ships with both modes present and both off; he can ask for `external` to be removed from the build entirely.
2. First features to switch on (proposal: `translate`, `draft`, `summarise`).
3. Yes to the table `ai_calls` and the permissions `ai.use` and `ai.admin`.
4. Whether `keep_copy` may be offered at all.

## 15. Estimates (not rules)
Local model: one 24 GB GPU machine beside the server is enough for 7B to 14B models and a handful of simultaneous requests, about 1,500 to 3,000 USD once; Arabic quality of small open models is weaker and must be tested first. External: for about 100 users at 20 calls a day of about 2,000 tokens, about 4 million tokens a day, a few tens to a low hundreds of USD a month depending on the model. Build time: 2 to 3 weeks for PRs 1 to 4, 5 to 6 weeks for all six.
