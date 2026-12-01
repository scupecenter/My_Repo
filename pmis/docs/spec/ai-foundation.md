# AI integration foundation (migration 1661, contract 0.15.1661)

Status: built in this PR. **Off by default.** Inert until a System Admin turns it on; no connection is configured on install.

## What it is
One isolated connection from the workspace to a model that speaks the OpenAI-compatible chat API (Ollama, vLLM, llama.cpp on a company server, or an external provider). Everything lives in its own pieces (setting `ai.config`, tables `ai_provider` and `ai_calls`, API module `apps/api/src/ai`, Settings > AI page) and can be removed without touching the rest of the system.

## Rules
- **Off by default, admin-only.** The master switch `enabled` is the instant kill switch: while off, every call is refused at the door. Changes need the `ai` edit right for all regions (System Admin by default), a reason, a step-up and If-Match; everything is audited.
- **Using a feature needs the `ai` view right.** No role has it until an admin grants it. A call also needs the feature's own switch and stays under the daily caps (per person and global).
- **Two modes.** `local`: the endpoint must resolve to loopback or private addresses only (http allowed, the model runs inside the network; nothing leaves the building). `external`: https to a public address only. The rule is checked when the setting is saved and again at every call.
- **The key is write-only.** The provider key is encrypted API-side (AES-256-GCM, the same envelope as the outbound destinations) and is never returned by any endpoint; the database only ever holds ciphertext.
- **Runs as the calling user.** The browser never talks to the model. Feature endpoints build prompts on the server from rows the caller can already see (row security stays the gate) and send text only; the model has no tools and no write path, and its answer comes back as a draft a person reads first.
- **Per-use audit.** Every call is one `ai_calls` row (who, feature, model, byte counts, status). Prompt and answer text are stored only while the admin switches `keep_text` on. A redaction list (literal texts) is applied to outgoing prompts.
- **No new dependency.** Plain HTTPS with a timeout and size caps; no SDK.

## The read-only feed token
The link's read path uses the existing **personal API tokens** (`docs/spec/personal-api-tokens.md`, migration 0890, off by default): a read-only, scoped token that reads as its owner, with row security still the gate. The AI link needs no new token kind and no new table for reads: an admin creates a token with only the read scopes the feed needs and stores it as the provider key of Settings > AI (encrypted, write-only). Read-only is the default state of the whole link; the write design is a separate spec (`docs/spec/ai-write-link.md`) and stays off unless the owner answers its questions.

## Feature switches
draft_text, summarize, nl_search, data_quality, doc_reading. The switches ship with the foundation; each feature's own UI and endpoint lands in its own PR and works only while its switch is on.

## Data reset
`ai_provider` and `ai_calls` are KEEP (configuration and audit), with the pmis_reset_owner grant.

## Decisions for the owner before merge
- New permission module `ai` (view = use the features, edit = Settings > AI); default: no role has either.
- New guarded setting `ai.config`; new tables `ai_provider` and `ai_calls` (RLS door tables).
