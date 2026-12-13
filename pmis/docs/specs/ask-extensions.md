# Ask extensions + settings unification

Migration 3240. Every extension is off by default in `ask.features.extensions`
(Settings > Ask); `POST /ask/extensions` refuses plainly while the named extension is off.

- `multi_step` — split a compound question into ordered steps (`max_steps`); with
  `execute: true` each step runs through the one Ask answer path.
- `research` — sub-question plan (`max_subquestions`); executed research flags unsourced
  steps while `require_sources` is on.
- `compare` — field-by-field comparison table over supplied items (`max_items`), differing
  rows flagged.
- `report_from_chat` — titled markdown/text report from question + answer + cited sources.
- `convert` — task/issue/decision **proposal** only (`status: draft`,
  `requires_confirmation: true`); Ask has no write door, a human confirms in the owning module.
- `glossary` — Arabic telecom glossary (built-in terms + admin `custom_terms`); matches are
  returned and, while on, injected into the AI prompt as definitions.
- `save_share` — persist a chat (`ask_saved_chats`, owner row, `retention_days` expiry);
  sharing only while `allow_share` is on, token stored as SHA-256 hash, read via
  `GET /ask/shared/{token}`.

## Unification

- `ask.features` is the single Ask settings set: enabled, tier, audit, confirm-query,
  question cap, daily cap, `require_citations`, `answer_language`, extensions.
- `ai.config.ask` keeps AI-side model tuning only (records/answer caps, anchoring, scope,
  temperature, system prompt); the duplicated citation/language/cap fields are removed there.
- The `local_model` tier reaches a model only through the AI system (the one AiInterface):
  `model_endpoint` is dropped from the settings shape, old clients sending it are ignored,
  and `ask_model_config()` reports `via: 'ai'` with no endpoint. Provider, sealed key, egress
  lock, DLP redaction, AI governance and the `ai_calls` audit therefore all apply.
