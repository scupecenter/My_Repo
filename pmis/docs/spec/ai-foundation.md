# AI integration foundation (migration 1661, contract 0.15.1661)

Status: built in this PR. **Off by default: no read, no write.** Inert until a System Admin chooses a mode; no connection is configured on install.

## What it is
One isolated connection from the workspace to a model that speaks the provider-compatible chat API (a model server on a company machine, or an external provider). Everything lives in its own pieces (setting `ai.config`, tables `ai_provider` and `ai_calls`, API module `apps/api/src/ai`, Settings > AI page) and can be removed without touching the rest of the system.

## Rules
- **Mode off / read / read_write, admin-only.** The admin chooses the mode in Settings: `off` (no read, no write; the default and the instant kill switch: every call is refused at the door), `read` (the read features) or `read_write` (read and write; write needs read). Changes need the `ai` edit right for all regions (System Admin by default), a reason, a step-up and If-Match; every change, a mode change included, writes an audit row.
- **Using a feature needs the `ai` view right.** No role has it until an admin grants it. A call also needs the feature's own switch and stays under the daily caps (per person and global).
- **Provider abstraction.** The setting names the active provider (`local` or `external`) and holds one entry per provider: the endpoint (provider-compatible base URL), the provider's model list with its default model, and its timeout. A local endpoint must resolve to loopback or private addresses only (http allowed; the model runs inside the network). An external endpoint needs https on a public address. The rule is checked when the setting is saved and again at every call.
- **Nothing leaves the network unless the admin allows it.** `external_allowed` (default off) is the lock: every external call, the primary one or a fallback, is refused while it is off. With `fallback` on, a failed call retries once against the other provider; an external fallback still needs `external_allowed`.
- **The keys are write-only.** One provider key per provider, encrypted API-side (AES-256-GCM, the same envelope as the outbound destinations); never returned by any endpoint; the database only ever holds ciphertext. A local server usually needs no key; the row is optional per provider.
- **Runs as the calling user.** The browser never talks to the model. Feature endpoints build prompts on the server from rows the caller can already see (row security stays the gate) and send text only; the model has no tools, and its answer comes back as a draft a person reads first. The write side is separate (`docs/spec/ai-write-link.md`, migration 2020): off by default, its own switches, tokens and right; the model still only proposes.
- **Per-use audit, kept for a bounded time.** Every call is one `ai_calls` row (who, feature, the provider and model actually used, byte counts, status). Prompt and answer text are stored only while the admin switches `keep_text` on. A redaction list (literal texts) is applied to outgoing prompts. The daily retention sweep (migration 1662) deletes audit rows older than `retention_days` (7..3650, default 365; a Settings save changes it, a registry tick switches the sweep off).
- **No new dependency.** Plain HTTPS with the configured timeout and size caps; no SDK. Answers stream (provider-compatible `stream: true`, the de facto standard every local server speaks): the client accumulates the tokens and hands each piece to the feature endpoint as it arrives, so a long answer shows progress instead of blocking.

## The read-only feed token
The link's read path uses the existing **personal API tokens** (`docs/spec/personal-api-tokens.md`, migration 0890, off by default): a read-only, scoped token that reads as its owner, with row security still the gate. The AI link needs no new token kind and no new table for reads: an admin creates a token with only the read scopes the feed needs and stores it as the provider key of Settings > AI (encrypted, write-only). Read-only is the default working state of the whole link; the write design is a separate spec (`docs/spec/ai-write-link.md`) and works only in mode `read_write`, which stays off unless the owner answers its questions.

## Feature switches
draft_text, summarize, nl_search, data_quality, doc_reading, ask, doc_pdf. The switches ship with the foundation; each feature's own UI and endpoint lands in its own PR and works only while its switch is on and the mode is not off.

## Read scopes (9592)
One view-only permission module `ai_read` with a screen per kind of data: sites, tasks, registers, documents, companies, warehouse, reports, dashboards. The AI reads a kind of data for a person only when the mode is not off, the person holds `ai` view and holds `ai_read.<scope>` view (granting `ai_read` itself grants all scopes). No role has any of them by default; admins toggle them in the permission grid. Row security and field masks still apply on top. Every reader (record reader, library documents, report generation) must call `ai_can_read(scope)` first. Decision (best/most precise rule): per-scope rights, not one global read key, so an admin can give the AI documents without giving it companies. Uses migration 9592; no table, no new role.

## Data reset
`ai_provider` and `ai_calls` are KEEP (configuration and audit), with the pmis_reset_owner grant. The write side adds `ai_write_keys` and `ai_write_requests` (KEEP, same grant); the daily retention sweep also deletes settled write requests older than `retention_days`.

## Decisions for the owner before merge
- New permission module `ai` (view = use the features, edit = Settings > AI); default: no role has either.
- New guarded setting `ai.config`: the access mode (off/read/read_write), the provider abstraction (active provider, per-provider endpoint, model list, default model, timeout), the external_allowed lock and the fallback switch live in this one setting; no second key.
- New tables `ai_provider` (one row per provider: local, external; the encrypted keys) and `ai_calls` (the per-use audit, with the provider and model actually used) as RLS door tables.

## PDF reading (doc_pdf, migration 9733)
`POST /ai/doc-reading` also takes `application/pdf`, behind the new switch `doc_pdf` (default off). It works only while `doc_pdf` and `doc_reading` are both on and the mode is not off; the door refuses otherwise with the same 403 as every switched-off feature. Limits: the 10 MB upload cap of images (`content_base64` up to 14M characters) and at most 50 pages. Pages with a text layer go to the model as page-tagged text; pages without one (scans) are rendered to images and go through the same vision path as a photo. Every call is an `ai_calls` row with feature `doc_pdf`, the bytes and the provider; with `keep_text` off nothing of the prompt or the answer is stored. Daily counters and the redaction and masking rules are the same as for every feature; the upload is never stored.

Decisions (2026-12-10): the 50-page cap is fixed in code (not a setting); scanned pages are rendered at scale 2 and re-encoded as JPEG at most 1600 px wide; audio, video and spreadsheets are not read.
