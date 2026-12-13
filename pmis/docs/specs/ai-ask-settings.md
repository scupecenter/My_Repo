# AI Ask settings + AI governance

Migration 9937: `ai.config` holds the AI-side Ask model tuning and the AI governance settings,
edited in Settings > AI. The ask feature itself stays off by default.

## Settings ownership (one source each)

- `ask.features` (Ask module, 3210/3240) owns: enabled, tier, audit, confirm-query, the question
  cap, the daily cap, `require_citations` and `answer_language`.
- `ai.config.ask` owns model tuning only: `max_records` (0 = the `ai.reader` cap),
  `max_answer_chars`, `allow_unanchored`, `scope_kinds`, `temperature`, `system_prompt_extra`.
  The former duplicates (`max_question_chars`, `per_user_daily`, `require_citations`,
  `answer_language`) are removed from `ai.config.ask`.
- `ai.config` owns providers (local/paid), sealed keys, the egress lock, DLP redaction
  (`redact` + masked fields), caps and the `ai_calls` audit. Ask reaches a model only through
  the one AiInterface; there is no Ask-side model endpoint.

## Governance (`ai.config.governance`, every switch off by default)

- `evaluation` — admin golden-case runs (`POST /settings/ai/eval`) through the configured model,
  pass-rate gate (`min_pass_rate`, `max_cases`, `block_on_fail`).
- `registry` — approved/blocked model patterns (trailing `*` wildcard), `require_approved`.
- `versioning` — active `prompt_version` / `agent_version`, stamped on traced calls.
- `analytics` — usage aggregation over `ai_calls` (`GET /settings/ai/analytics`, group by
  feature/provider/model/status).
- `feedback` — one up/down rating per user per own call (`POST /ai/feedback`, `ai_feedback`),
  negative-reason rule and summary threshold.
- `observability` — sampled trace stamp (`trace_id`, versions, optional prompt hash) on `ai_calls`.
- `knowledge` — allowed/blocked source kinds and `require_sources`, enforced before a model call.
- `routing` — strategy (configured/local-first/external-first), explicit fallback chain and
  `max_attempts`; the external lock still applies per attempt. While off, the legacy
  configured-provider + fallback behaviour is unchanged.

The database validates the whole object in `admin_set_ai_config`; a stored configuration without
ask/governance objects reads the defaults.
