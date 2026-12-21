# AI Ask settings + AI governance

Migration 9937: `ai.config` holds the AI-side Ask model tuning and the AI governance settings,
edited in Settings > AI. The ask feature itself stays off by default.

## Settings ownership (one source each)

- `ask.features` (Ask module, 3210/3240/9939/9940) owns: enabled, tier, audit, confirm-query, the
  question cap, the daily cap, `require_citations`, `answer_language`, the per-surface experience
  switches and `experience.visibility` for the one Ask entry, panel and shortcut.
- `ai.config.ask` owns model tuning only: `max_records` (0 = the `ai.reader` cap),
  `max_answer_chars`, `allow_unanchored`, `scope_kinds`, `temperature`, `system_prompt_extra`.
  The former duplicates (`max_question_chars`, `per_user_daily`, `require_citations`,
  `answer_language`) are removed from `ai.config.ask`.
- `ai.config` owns providers (local/paid), sealed keys, the egress lock, DLP redaction
  (`redact` + masked fields), caps and the `ai_calls` audit. Ask reaches a model only through
  the one AiInterface; there is no Ask-side model endpoint.

## Governance (`ai.config.governance`, every switch off by default)

The five additions of Master 8403-8407, all inside this carrier and Settings > AI:

- `evaluation` (8403) — versioned golden sets (Arabic telecom Q&A, citations, refusal, RLS-leak,
  masking, custom) plus ad-hoc cases, run by `POST /settings/ai/eval` through the normal door or
  against a candidate provider/model before activation. Every run is recorded in `ai_eval_runs`
  with each case linked to its `ai_calls` row and per-category pass rates; a borderline failure
  (within `borderline_margin`, or any failure while `require_human_review` is on) queues in
  `ai_eval_reviews` for a human decision (`GET /settings/ai/eval/reviews`,
  `POST /settings/ai/eval/reviews/{id}/decision`, admin + step-up, audited). While
  `gate_on_change` + `block_on_fail` are on, activating a provider/default-model/prompt-version
  change without a passing recorded run for that exact candidate fingerprint is refused (422).
- `registry` (8404) — approved/blocked model patterns plus registry entries per provider/model
  (capabilities, context tokens, input/output cost per 1k, currency, data residency, expected
  latency, status approved/blocked/deprecated/pending). Blocked/deprecated entries never run;
  `require_approved` needs an approved entry or pattern.
- `versioning` (8404) — system-prompt versions (draft/approved/active/retired, one active) with
  `POST /settings/ai/prompt-diff` for approve/rollback review; rollback is activating an approved
  earlier version (audited with the configuration). The active prompt text prefixes governed
  calls, and every call is stamped with model + prompt/agent version while versioning is on.
- `analytics` (8405) — usage/cost/latency observability over `ai_calls`
  (`GET /settings/ai/analytics`, group by feature/provider/model/status/user): estimated tokens,
  estimated cost from registry entries, average/p95 latency, and alert thresholds (error rate,
  daily cost, latency p95; 0 = off).
- `feedback` (8405) — one up/down rating per user per own call (`POST /ai/feedback`,
  `ai_feedback`) with an optional correction; negative-reason rule, summary threshold, retention
  window, and corrections feeding draft golden cases
  (`GET /settings/ai/feedback/candidates`) while `feed_eval` is on.
- `observability` — sampled trace stamp (`trace_id`, versions, optional prompt hash) on `ai_calls`.
- `knowledge` (8406) — allowed/blocked source kinds, `require_sources`, and governed sources
  (kind, owner, status draft/approved/expired/revoked, version, review/expiry dates, approver):
  approval before indexing (`require_approved_source`), stale detection (`block_stale`),
  de-index on expiry/revoke, conflict detection (two approved versions of one kind) at
  `GET /settings/ai/knowledge`, and citation freshness (source version/owner/review date) on
  answer sources.
- `routing` (8407) — strategy (configured/local-first/external-first), explicit fallback chain,
  `max_attempts`, and policy rules by feature/language/sensitivity with cost/latency budgets
  (registry-entry based demotion); sensitive work stays local while `sensitive_local_only` is
  on, the external egress lock still applies per attempt, the decision/fallback reason is stamped
  on `ai_calls.routing_reason`, and `POST /settings/ai/routing/simulate` previews a decision
  without calling a model. While off, the legacy configured-provider + fallback behaviour is
  unchanged.

The database validates the whole object in `admin_set_ai_config`; a stored configuration without
ask/governance objects reads the defaults. New tables `ai_eval_runs`/`ai_eval_reviews` carry
forced row-level security with definer-door policies only, like `ai_feedback`.

## Ask visibility (`ask.features.experience.visibility`, Settings > Ask)

Ahmed acceptance criterion, unified with the Ask experience already on main (9939): there is
exactly one Ask entry, one panel and one shortcut. On wide screens a fixed header entry opens
the contextual Ask panel — never a floating button over tables, forms or maps. On mobile,
Connect and field surfaces a restricted navigation entry (bottom tab bar, or the menu drawer
while no tab bar shows) opens the same panel as a bottom sheet; the contextual bar, the command
palette action and "Ask about this record" open that same panel with their visible context.
Admin settings, inside `ask.features.experience` beside the per-surface switches: `show`
(show/hide), `position` (`header_start`|`header_end`), `size` (`sm`|`md`|`lg`), `shortcut`
(`ctrl+shift+k`|`ctrl+.`|`ctrl+/`|`alt+a`|`none`, never while typing) and `excluded_surfaces`
(subset of `tables|forms|maps|connect|field|reports|settings|records|centres`; the surface is
derived from the route). Defaults: shown, header end, medium, Ctrl+Shift+K, nothing excluded;
a save without `visibility` keeps the stored one. `ai.config.ask` holds model tuning only and
refuses a visibility key — there is no second visibility set. The entry additionally requires
the caller's `ai` view role permission inside their membership (region) scope, and the
independent Ask module actually present: `GET /ai/ask/availability` answers `{available}` with
200 in both cases, and while the module is absent no Ask entry is shown at all, so a shown
entry never fails with the delegation 503. Questions run through the one panel and `POST /ask`
(context, history, Connect threads); there is no parallel answer door. The Ask module itself
is not duplicated here.
