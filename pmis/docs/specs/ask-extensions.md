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

## Additions depth (11986)

- `multi_step` — visible plan with read/write classification; write steps return
  `awaiting_confirmation` unless `confirm_write`; `pause_after_steps` + `resume_from`
  checkpointing with a full trace; step budget stays `max_steps`.
- `compare` — entities/periods/projects with per-item citations, numeric delta/delta_pct vs
  the first item, plain reason, significance threshold setting, markdown export (`op: export`,
  gated by `allow_export`) for Report Center.
- `convert` — proposal gains owner, due date (`default_due_days`), linked record, conversation
  link and duplicate flag/key; `confirm_write` hands it to the owning
  `message_task_proposal_create` / `decision_register_create` door when that carrier is merged,
  otherwise the wiring status says `owner_door_not_merged` plainly. No duplicate path.
- `glossary` — CW/TE/HOTO/On-Air/grid_power/optical_fiber/PAT/FAC plus synonyms, `version`,
  versioned export and JSON/CSV import (`op: export|import`); import alone changes nothing,
  terms are saved as `custom_terms` in Settings > Ask.
- `save_share` — `op: save|list|open|share|revoke|bookmark`; named user/group shares
  (`ask_chat_shares`) with expiry and revoke, access re-checked at open (group membership
  included) so no snapshot leaks; external token share needs the separate
  `allow_external_share` switch, off by default; revoked tokens read as not found.
- `research` — executed runs return a cited dossier: sections, deduped/capped sources, gaps,
  contradictions, confidence and explicit limits; external sources are off by default
  (`allow_external`) and are never invented when on but not fetched.
