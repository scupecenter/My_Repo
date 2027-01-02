-- ---------------------------------------------------------------------------------------------------------------------
-- 202701021256_report_ai: AI features of the intelligence center (R1-11, wave 5; correction 22:40).
-- Mirror: db/sql/202701021256_report_ai.sql (kept identical to prisma/migrations/202701021256_report_ai/migration.sql).
-- Re-founded on current main (lexicographic migration order: 1670 runs after the 1661/1662 AI foundation; the former 10142/11722 ran before it): the existing AI system is consumed, no parallel AI is built.
--
-- WHY. The intelligence center needs an AI layer over its seven domains — natural-language query, executive
-- summary, anomaly and early warning, variance explanation — and the system already has a complete AI system
-- (provider abstraction, guarded ai.config, per-feature switches, daily caps, ai_calls audit). R1-11 wires the
-- four report features into that system as four new feature switches, off by default like every feature.
--
-- WHAT THIS ADDS.
--   1. The four feature names join the AI feature lists (the 9588 pattern, verbatim otherwise): the ai_calls
--      check, the ai_cfg defaults, admin_set_ai_config, ai_call_begin. Every report AI call is an ai_calls row
--      like any feature call, behind its own switch.
--   2. report_ai_outputs: one full audit row per AI output — feature, report, scope, output text, model and
--      provider, the ai_calls row, the cited sources, and the human workflow: draft -> confirmed -> sent, or
--      delivered (shown to the asker, never sent onward), or discarded. Sending is refused from draft: a human
--      must confirm generated content before it is sent anywhere.
--   3. report_ai_anomalies: the anomaly and early-warning rows (metric, as-of, observed value, expected band,
--      severity, status). The alert engine (R1-3) consumes the open high-severity rows as an alert source.
--   4. The guarded setting `reports.ai` (kill_switch off, require_confirmation on, summary_max_chars 4000,
--      anomaly_bands empty): changed only through admin_set_report_ai_config (reason + If-Match + audit).
--      The kill switch stops every report AI endpoint at once.
--   5. report_ai_metric_values(): the guarded metric read. When the PMO-09 dictionary is present it returns
--      the dictionary values for the asked keys (the caller's own regions, through pmo_metric_value); when it
--      is not present it returns an empty list and the features say so plainly — they never invent figures.
--      A metric with no computation yet is skipped, never fails the read.
--   6. Data-reset: both tables are KEEP (AI audit evidence).
-- Grounding rule (enforced by the service, stated here): every prompt is built from system data only — the
-- dictionary values in the caller's own scope, the saved-view definition, or records read as the caller
-- through the AI record reader (row security, masked fields omitted). No external source is ever read.
-- Not touched: the provider and the model (ai.config owns them); the ai_calls audit; the intelligence domains
-- themselves (R1-6/R1-7 own their computation — the AI layer reads their values, it does not compute them).
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

-- The audit rows may name the four new features.
ALTER TABLE ai_calls DROP CONSTRAINT ai_calls_feature_check;
ALTER TABLE ai_calls ADD CONSTRAINT ai_calls_feature_check CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'ask', 'ask_memory', 'semantic_index', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'));

CREATE OR REPLACE FUNCTION ai_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000, "embeddings_model": ""}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000, "embeddings_model": ""}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false, "ask": false, "ask_memory": false, "semantic_index": false, "report_summary": false, "report_anomaly": false, "report_variance": false, "report_nl_query": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": [], "retention_days": 365, "ask": {"max_records": 0, "max_answer_chars": 8000, "allow_unanchored": true, "scope_kinds": [], "temperature": 0.2, "system_prompt_extra": ""}, "governance": {"evaluation": {"enabled": false, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": false, "borderline_margin": 0.1, "require_human_review": false, "golden_sets": []}, "registry": {"enabled": false, "require_approved": false, "approved_models": [], "blocked_models": [], "entries": []}, "versioning": {"enabled": false, "prompt_version": "v1", "agent_version": "v1", "prompt_versions": []}, "analytics": {"enabled": false, "group_by": "feature", "alert_error_rate": 0, "alert_daily_cost": 0, "alert_latency_p95_ms": 0, "alert_min_calls": 1}, "feedback": {"enabled": false, "require_reason_for_negative": true, "min_rating_count": 1, "allow_correction": true, "feed_eval": true, "retention_days": 365}, "observability": {"enabled": false, "sample_rate": 1, "include_prompt_hash": false}, "knowledge": {"enabled": false, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": false, "deindex_on_expiry": true, "citation_freshness": true, "stale_after_days": 90, "sources": []}, "routing": {"enabled": false, "strategy": "configured", "fallback_chain": [], "max_attempts": 2, "sensitive_local_only": true, "rules": []}, "capabilities": {"enabled": false, "enforced": false, "switches": {"qc": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "automation": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "operations_manager": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "contracts": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "meetings": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "images": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "scheduling": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "finance": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "training": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "monitoring": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "writing": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}}}, "automation": {"enabled": false, "mode": "simulate", "max_actions_per_hour": 20, "require_approval_high_impact": true, "idempotency_required": true}}, "memory": {"session_ttl_hours": 24, "max_turns": 50, "max_sessions": 20, "context_turns": 10, "context_chars": 6000, "emergency_stop": false, "context_max_selection": 100, "clarification_enabled": true, "proposals_enabled": true}}'::jsonb;
BEGIN
  -- reader gate (tighten-only): a signed-in user (actor) or any signed job context; no anonymous caller reads the AI configuration.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'ai config requires a session or a job' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'ai.config';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  -- Union shape (ask/governance/memory/semantic/report): every section deep-merges over its defaults and a
  -- provider written before 9735 gains embeddings_model, so readers see one shape whichever carrier saved last.
  RETURN (d || v) || jsonb_build_object(
    'ask', ((d -> 'ask') || coalesce(v -> 'ask', '{}'::jsonb)) - 'visibility',
    'governance', (d -> 'governance') || coalesce(v -> 'governance', '{}'::jsonb),
    'memory', (d -> 'memory') || coalesce(v -> 'memory', '{}'::jsonb),
    'features', (d -> 'features') || coalesce(v -> 'features', '{}'::jsonb),
    'providers', jsonb_build_object(
      'local', (d -> 'providers' -> 'local') || coalesce(v -> 'providers' -> 'local', '{}'::jsonb),
      'external', (d -> 'providers' -> 'external') || coalesce(v -> 'providers' -> 'external', '{}'::jsonb)));
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; known text[] := ARRAY['access','provider','providers','external_allowed','fallback','features','per_user_daily','global_daily','keep_text','redact','retention_days','ask','governance','memory'];
        feats text[] := ARRAY['draft_text','summarize','nl_search','data_quality','doc_reading','ask','ask_memory','semantic_index','report_summary','report_anomaly','report_variance','report_nl_query']; prov text; p jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  -- No-wipe union save: a section, feature switch or embeddings_model the caller omitted (a client that
  -- predates it) keeps its stored value; only an explicit value in this save changes it. The row lock is
  -- taken first so the fill and the store below are one atomic save.
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  cur := public.ai_cfg();
  IF p_body IS NOT NULL AND jsonb_typeof(p_body) = 'object' THEN
    p_body := p_body || jsonb_build_object(
      'ask', coalesce(p_body -> 'ask', cur -> 'ask'),
      'governance', coalesce(p_body -> 'governance', cur -> 'governance'),
      'memory', coalesce(p_body -> 'memory', cur -> 'memory'),
      'features', CASE WHEN jsonb_typeof(p_body -> 'features') = 'object'
                       THEN (cur -> 'features') || (p_body -> 'features') ELSE p_body -> 'features' END,
      'providers', CASE WHEN jsonb_typeof(p_body -> 'providers') = 'object'
                        THEN jsonb_build_object(
                          'local', CASE WHEN jsonb_typeof(p_body -> 'providers' -> 'local') = 'object'
                                        THEN (cur -> 'providers' -> 'local') || (p_body -> 'providers' -> 'local')
                                        ELSE p_body -> 'providers' -> 'local' END,
                          'external', CASE WHEN jsonb_typeof(p_body -> 'providers' -> 'external') = 'object'
                                           THEN (cur -> 'providers' -> 'external') || (p_body -> 'providers' -> 'external')
                                           ELSE p_body -> 'providers' -> 'external' END)
                        ELSE p_body -> 'providers' END);
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x <> ALL (known))
     OR jsonb_typeof(p_body -> 'access') <> 'string' OR (p_body ->> 'access') NOT IN ('off', 'read', 'read_write')
     OR jsonb_typeof(p_body -> 'provider') <> 'string' OR (p_body ->> 'provider') NOT IN ('local', 'external')
     OR jsonb_typeof(p_body -> 'providers') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'providers') x WHERE x NOT IN ('local', 'external'))
     OR jsonb_typeof(p_body -> 'providers' -> 'local') IS NULL OR jsonb_typeof(p_body -> 'providers' -> 'external') IS NULL
     OR jsonb_typeof(p_body -> 'external_allowed') <> 'boolean'
     OR jsonb_typeof(p_body -> 'fallback') <> 'boolean'
     OR jsonb_typeof(p_body -> 'features') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'features') x WHERE x <> ALL (feats))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'features') e WHERE jsonb_typeof(e.value) <> 'boolean')
     OR jsonb_typeof(p_body -> 'per_user_daily') <> 'number' OR (p_body ->> 'per_user_daily')::int NOT BETWEEN 1 AND 1000
     OR jsonb_typeof(p_body -> 'global_daily') <> 'number' OR (p_body ->> 'global_daily')::int NOT BETWEEN 1 AND 100000
     OR jsonb_typeof(p_body -> 'keep_text') <> 'boolean'
     OR jsonb_typeof(p_body -> 'redact') <> 'array' OR jsonb_array_length(p_body -> 'redact') > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'redact') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 100)
     OR jsonb_typeof(p_body -> 'retention_days') <> 'number' OR (p_body ->> 'retention_days')::int NOT BETWEEN 7 AND 3650
     OR jsonb_typeof(p_body -> 'ask') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'ask') x WHERE x NOT IN
          ('max_records','max_answer_chars','allow_unanchored','scope_kinds','temperature','system_prompt_extra'))
     OR jsonb_typeof(p_body -> 'governance') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'governance') x WHERE x NOT IN
          ('evaluation','registry','versioning','analytics','feedback','observability','knowledge','routing','capabilities','automation'))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'governance') e
                 WHERE jsonb_typeof(e.value) <> 'object' OR jsonb_typeof(e.value -> 'enabled') <> 'boolean')
     OR jsonb_typeof(p_body #> ARRAY['ask','max_records']) <> 'number'
     OR (p_body #>> ARRAY['ask','max_records'])::int NOT BETWEEN 0 AND 10000
     OR jsonb_typeof(p_body #> ARRAY['ask','max_answer_chars']) <> 'number'
     OR (p_body #>> ARRAY['ask','max_answer_chars'])::int NOT BETWEEN 200 AND 100000
     OR jsonb_typeof(p_body #> ARRAY['ask','allow_unanchored']) <> 'boolean'
     OR jsonb_typeof(p_body #> ARRAY['ask','scope_kinds']) <> 'array'
     OR jsonb_array_length(p_body #> ARRAY['ask','scope_kinds']) > 20
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body #> ARRAY['ask','scope_kinds']) e
                 WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 60)
     OR jsonb_typeof(p_body #> ARRAY['ask','temperature']) <> 'number'
     OR (p_body #>> ARRAY['ask','temperature'])::numeric NOT BETWEEN 0 AND 2
     OR jsonb_typeof(p_body #> ARRAY['ask','system_prompt_extra']) <> 'string'
     OR char_length(p_body #>> ARRAY['ask','system_prompt_extra']) > 2000
     THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {access off|read|read_write, provider local|external, providers {local, external} each {endpoint_url (http(s) URL or empty), models (at most 20 names), default_model (empty or one of models), timeout_ms 3000..120000, embeddings_model (a model name or empty)}, external_allowed, fallback, features {draft_text, summarize, nl_search, data_quality, doc_reading, ask, ask_memory, semantic_index, report_summary, report_anomaly, report_variance, report_nl_query}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts), retention_days 7..3650, ask {max_records 0..10000 (0 = the reader cap), max_answer_chars 200..100000, allow_unanchored, scope_kinds (at most 20), temperature 0..2, system_prompt_extra up to 2000 chars}, governance {evaluation, registry, versioning, analytics, feedback, observability, knowledge, routing, capabilities, automation} each an object with an enabled boolean (all off by default), memory {session_ttl_hours, max_turns, max_sessions, context_turns, context_chars, emergency_stop, context_max_selection, clarification_enabled, proposals_enabled}}.');
  END IF;
  FOREACH prov IN ARRAY ARRAY['local', 'external'] LOOP
    p := p_body -> 'providers' -> prov;
    IF jsonb_typeof(p) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN ('endpoint_url', 'models', 'default_model', 'timeout_ms', 'embeddings_model'))
       OR jsonb_typeof(p -> 'endpoint_url') <> 'string' OR char_length(p ->> 'endpoint_url') > 200
       OR ((p ->> 'endpoint_url') <> '' AND (p ->> 'endpoint_url') !~ '^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$')
       OR (prov = 'external' AND (p ->> 'endpoint_url') <> '' AND (p ->> 'endpoint_url') NOT LIKE 'https://%')
       OR jsonb_typeof(p -> 'models') <> 'array' OR jsonb_array_length(p -> 'models') > 20
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'models') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 120)
       OR jsonb_typeof(p -> 'default_model') <> 'string'
       OR ((p ->> 'default_model') <> '' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'models') mm WHERE mm = p ->> 'default_model'))
       OR (p ? 'embeddings_model' AND (jsonb_typeof(p -> 'embeddings_model') <> 'string' OR char_length(p ->> 'embeddings_model') > 120))
       OR jsonb_typeof(p -> 'timeout_ms') <> 'number' OR (p ->> 'timeout_ms')::int NOT BETWEEN 3000 AND 120000 OR (p ->> 'timeout_ms')::int <> (p ->> 'timeout_ms')::numeric THEN
      PERFORM public.wfe_err1(concat('/providers/', prov), 'invalid', 'A provider is {endpoint_url (http(s) URL or empty; external needs https), models (at most 20 names of 1..120 chars), default_model (empty or one of models), timeout_ms 3000..120000, embeddings_model (a model name of at most 120 chars, or empty when embeddings are not configured)}.');
    END IF;
  END LOOP;
  IF p_body ? 'memory' AND (jsonb_typeof(p_body -> 'memory') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'memory') x WHERE x NOT IN ('session_ttl_hours','max_turns','max_sessions','context_turns','context_chars','emergency_stop','context_max_selection','clarification_enabled','proposals_enabled'))
     OR coalesce((p_body -> 'memory' ->> 'session_ttl_hours')::int, 24) NOT BETWEEN 1 AND 720
     OR coalesce((p_body -> 'memory' ->> 'max_turns')::int, 50) NOT BETWEEN 1 AND 50
     OR coalesce((p_body -> 'memory' ->> 'max_sessions')::int, 20) NOT BETWEEN 1 AND 100
     OR coalesce((p_body -> 'memory' ->> 'context_turns')::int, 10) NOT BETWEEN 0 AND 50
     OR coalesce((p_body -> 'memory' ->> 'context_chars')::int, 6000) NOT BETWEEN 0 AND 60000
     OR coalesce(jsonb_typeof(p_body -> 'memory' -> 'emergency_stop'), 'boolean') <> 'boolean'
     OR coalesce((p_body -> 'memory' ->> 'context_max_selection')::int, 100) NOT BETWEEN 0 AND 500
     OR coalesce(jsonb_typeof(p_body -> 'memory' -> 'clarification_enabled'), 'boolean') <> 'boolean'
     OR coalesce(jsonb_typeof(p_body -> 'memory' -> 'proposals_enabled'), 'boolean') <> 'boolean') THEN
    PERFORM public.wfe_err1('/memory', 'invalid', 'Memory settings are {session_ttl_hours 1..720, max_turns 1..50, max_sessions 1..100, context_turns 0..50, context_chars 0..60000, emergency_stop boolean, context_max_selection 0..500, clarification_enabled boolean, proposals_enabled boolean}.');
  END IF;
  -- The dependencies (refuse, never a silent cascade): ask_memory needs ask; semantic_index serves ask and nl_search and needs at least one of them, in the same save.
  IF coalesce((p_body -> 'features' ->> 'ask_memory')::boolean, false) AND NOT coalesce((p_body -> 'features' ->> 'ask')::boolean, false) THEN
    PERFORM public.wfe_err1('/features/ask_memory', 'invalid', 'Ask memory needs the ask feature: switch ask on with it, or switch ask_memory off.');
  END IF;
  IF coalesce((p_body -> 'features' ->> 'semantic_index')::boolean, false)
     AND NOT coalesce((p_body -> 'features' ->> 'ask')::boolean, false)
     AND NOT coalesce((p_body -> 'features' ->> 'nl_search')::boolean, false) THEN
    PERFORM public.wfe_err1('/features/semantic_index', 'invalid', 'The semantic index serves ask and nl_search: switch one of them on with it, or switch semantic_index off.');
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  res := public.ai_state();
  PERFORM public.log_audit_write('ai_config_update', 'setting', 'ai.config', cur, public.ai_cfg(), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION ai_call_begin(p_feature text, p_provider text, p_model text, p_request_bytes integer, p_prompt text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); keep boolean; v uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'access') = 'off' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF p_feature IS NULL OR p_feature NOT IN ('draft_text','summarize','nl_search','data_quality','doc_reading','ask','semantic_index','report_summary','report_anomaly','report_variance','report_nl_query')
     OR NOT coalesce((c -> 'features' ->> p_feature)::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This AI feature is switched off.'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'view') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to use AI features.')); END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  IF p_provider = 'external' AND NOT coalesce((c ->> 'external_allowed')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The external provider is locked (external_allowed is off); no data leaves the network.'));
  END IF;
  IF (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = a) >= (c ->> 'per_user_daily')::int
     OR (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now())) >= (c ->> 'global_daily')::int THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('detail', 'The daily AI limit is reached.'));
  END IF;
  keep := coalesce((c ->> 'keep_text')::boolean, false);
  INSERT INTO public.ai_calls (user_id, feature, provider, model, request_bytes, prompt_text)
  VALUES (a, p_feature, p_provider, coalesce(left(p_model, 120), ''), greatest(coalesce(p_request_bytes, 0), 0), CASE WHEN keep THEN left(p_prompt, 100000) END)
  RETURNING id INTO v;
  RETURN v;
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.ai',
        '{"kill_switch": false, "require_confirmation": true, "summary_max_chars": 4000, "anomaly_bands": {}}'::jsonb,
        'Report AI controls (1670, R1-11): kill switch, human confirmation before sending, summary length, anomaly bands. Changed only through admin_set_report_ai_config.',
        now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_ai ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_ai_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_ai_delete ON settings;
CREATE TRIGGER b_settings_reports_ai BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.ai') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_ai_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.ai' OR NEW.key = 'reports.ai') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_ai_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.ai') EXECUTE FUNCTION settings_guarded_keys();

-- One full audit row per AI output. Status: draft (generated, not yet reviewed) -> confirmed (a human approved
-- it for sending) -> sent; delivered (shown to the asker, never sent onward); discarded.
CREATE TABLE report_ai_outputs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feature        text NOT NULL CHECK (feature IN ('report_summary', 'report_anomaly', 'report_variance', 'report_nl_query')),
  report_view_id uuid REFERENCES saved_views(id) ON DELETE SET NULL,
  scope          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scope) = 'object' AND length(scope::text) <= 4000),
  output_text    text NOT NULL CHECK (length(output_text) BETWEEN 1 AND 200000),
  model          text NOT NULL DEFAULT '' CHECK (length(model) <= 120),
  provider       text NOT NULL DEFAULT '' CHECK (provider IN ('', 'local', 'external')),
  ai_call_id     uuid REFERENCES ai_calls(id) ON DELETE SET NULL,
  sources        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array'),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'sent', 'delivered', 'discarded')),
  grounding      text NOT NULL DEFAULT 'system_data_only' CHECK (grounding IN ('system_data_only', 'report_definition_only')),
  created_by     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  confirmed_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at   timestamptz,
  sent_at        timestamptz,
  CONSTRAINT report_ai_outputs_confirmed_stamp CHECK (status NOT IN ('draft', 'delivered') OR confirmed_at IS NULL),
  CONSTRAINT report_ai_outputs_sent_stamp CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);
CREATE INDEX report_ai_outputs_creator ON report_ai_outputs (created_by, created_at DESC);
CREATE INDEX report_ai_outputs_status ON report_ai_outputs (status, created_at DESC);

CREATE TABLE report_ai_anomalies (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric_key    text NOT NULL CHECK (length(btrim(metric_key)) BETWEEN 1 AND 120),
  as_of         date NOT NULL DEFAULT CURRENT_DATE,
  observed_value numeric,
  expected_low  numeric,
  expected_high numeric,
  severity      text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'high')),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'dismissed')),
  ai_output_id  uuid REFERENCES report_ai_outputs(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  CONSTRAINT report_ai_anomalies_ack_stamp CHECK ((status <> 'open' OR acknowledged_at IS NULL) AND (status <> 'acknowledged' OR acknowledged_at IS NOT NULL))
);
CREATE INDEX report_ai_anomalies_open ON report_ai_anomalies (status, severity, created_at DESC);
CREATE INDEX report_ai_anomalies_metric ON report_ai_anomalies (metric_key, as_of DESC);

ALTER TABLE report_ai_outputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_ai_outputs FORCE ROW LEVEL SECURITY;
ALTER TABLE report_ai_anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_ai_anomalies FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON report_ai_outputs;
    CREATE POLICY rls_definer ON report_ai_outputs FOR ALL TO sham_definer USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS rls_definer_anomalies ON report_ai_anomalies;
    CREATE POLICY rls_definer_anomalies ON report_ai_anomalies FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- The effective report-AI configuration: the stored value over the defaults.
CREATE OR REPLACE FUNCTION report_ai_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"kill_switch": false, "require_confirmation": true, "summary_max_chars": 4000, "anomaly_bands": {}}'::jsonb
    || coalesce((SELECT value FROM public.settings WHERE key = 'reports.ai'), '{}'::jsonb)
$$;
REVOKE ALL ON FUNCTION report_ai_cfg() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_cfg() TO sham_app;

-- The guarded write of reports.ai (System Admin or full settings delegate + reason + If-Match + audit).
CREATE OR REPLACE FUNCTION admin_set_report_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('kill_switch','require_confirmation','summary_max_chars','anomaly_bands'))
     OR jsonb_typeof(p_body -> 'kill_switch') <> 'boolean'
     OR jsonb_typeof(p_body -> 'require_confirmation') <> 'boolean'
     OR (p_body ->> 'summary_max_chars')::int NOT BETWEEN 500 AND 20000
     OR jsonb_typeof(p_body -> 'anomaly_bands') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'anomaly_bands') x WHERE x !~ '^[a-z0-9_]{1,120}$')
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'anomaly_bands') e
                 WHERE jsonb_typeof(e.value) <> 'object'
                    OR jsonb_typeof(e.value -> 'low') <> 'number' OR jsonb_typeof(e.value -> 'high') <> 'number'
                    OR (e.value ->> 'low')::numeric >= (e.value ->> 'high')::numeric
                    OR (e.value ->> 'severity') NOT IN ('info', 'warning', 'high')) THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The report AI configuration is {kill_switch, require_confirmation, summary_max_chars 500..20000, anomaly_bands {metric_key: {low, high (low < high), severity info|warning|high}}}.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.ai' FOR UPDATE;
  cur := public.report_ai_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.ai') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the report AI configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.ai';
  PERFORM public.log_audit_write('report_ai_config_update', 'setting', 'reports.ai', cur, public.report_ai_cfg(), btrim(p_reason));
  RETURN public.report_ai_cfg();
END $$;
REVOKE ALL ON FUNCTION admin_set_report_ai_config(jsonb, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_set_report_ai_config(jsonb, text, integer) TO sham_app;

-- The guarded metric read. When the PMO-09 dictionary is present it returns the dictionary values for the asked
-- keys (the caller's own regions, through pmo_metric_value); when it is not present it returns an empty list.
-- A metric with no computation yet is skipped, never fails the read.
CREATE OR REPLACE FUNCTION report_ai_metric_values(p_keys text[], p_region_id int, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out jsonb := '[]'::jsonb; v jsonb; k text; has_dict boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE p.proname = 'pmo_metrics_json' AND n.nspname = 'public') INTO has_dict;
  IF NOT has_dict THEN RETURN '[]'::jsonb; END IF;
  FOREACH k IN ARRAY coalesce(p_keys, ARRAY[]::text[]) LOOP
    BEGIN
      SELECT public.pmo_metric_value(k, p_region_id, p_as_of) INTO v;
      out := out || jsonb_build_array(v);
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;
    END;
  END LOOP;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION report_ai_metric_values(text[], int, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_metric_values(text[], int, date) TO sham_app;

-- The key-only read is the same door with no region/as-of narrowing.
CREATE OR REPLACE FUNCTION report_ai_metric_values(p_keys text[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.report_ai_metric_values(p_keys, NULL::int, NULL::date)
$$;
REVOKE ALL ON FUNCTION report_ai_metric_values(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_metric_values(text[]) TO sham_app;

-- Records one AI output: the full audit row (feature, report, scope, text, model, provider, ai_calls row,
-- cited sources, status). The service writes it right after runFeature returns.
CREATE OR REPLACE FUNCTION report_ai_output_record(p_feature text, p_report_view_id uuid, p_scope jsonb, p_ai_call_id uuid, p_output_text text, p_sources jsonb, p_status text, p_grounding text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v_id uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_feature NOT IN ('report_summary', 'report_anomaly', 'report_variance', 'report_nl_query') THEN
    PERFORM public.wfe_err1('/feature', 'invalid', 'A report AI feature is report_summary, report_anomaly, report_variance or report_nl_query.');
  END IF;
  IF p_status NOT IN ('draft', 'delivered') THEN
    PERFORM public.wfe_err1('/status', 'invalid', 'A new output is draft (to be confirmed before sending) or delivered (shown to the asker).');
  END IF;
  IF p_grounding NOT IN ('system_data_only', 'report_definition_only') THEN
    PERFORM public.wfe_err1('/grounding', 'invalid', 'Grounding is system_data_only or report_definition_only.');
  END IF;
  IF p_output_text IS NULL OR length(btrim(p_output_text)) NOT BETWEEN 1 AND 200000 THEN
    PERFORM public.wfe_err1('/output_text', 'invalid', 'Output text is 1..200000 characters.');
  END IF;
  INSERT INTO public.report_ai_outputs (feature, report_view_id, scope, output_text, model, provider, ai_call_id, sources, status, grounding, created_by)
  SELECT p_feature, p_report_view_id, coalesce(p_scope, '{}'::jsonb), p_output_text,
         coalesce((SELECT c.model FROM public.ai_calls c WHERE c.id = p_ai_call_id), ''),
         coalesce((SELECT c.provider FROM public.ai_calls c WHERE c.id = p_ai_call_id), ''),
         p_ai_call_id, coalesce(p_sources, '[]'::jsonb), p_status, p_grounding, a
  RETURNING report_ai_outputs.id INTO v_id;
  PERFORM public.log_audit_write('report_ai_output_created', 'report_ai_output', v_id::text, NULL,
    jsonb_build_object('feature', p_feature, 'report_view_id', p_report_view_id, 'status', p_status, 'ai_call_id', p_ai_call_id),
    'AI output recorded (full audit row).');
  RETURN jsonb_build_object('id', v_id, 'feature', p_feature, 'status', p_status, 'ai_call_id', p_ai_call_id);
END $$;
REVOKE ALL ON FUNCTION report_ai_output_record(text, uuid, jsonb, uuid, text, jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_output_record(text, uuid, jsonb, uuid, text, jsonb, text, text) TO sham_app;

-- A human confirms a draft output for sending. Only a draft can be confirmed, and only by its creator or a
-- System Admin (the same scope as the outputs list); anyone else sees not_found.
CREATE OR REPLACE FUNCTION report_ai_output_confirm(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.report_ai_outputs WHERE id = p_id
    AND (created_by = a OR public.app_actor_is_system_admin());
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft output can be confirmed.')); END IF;
  UPDATE public.report_ai_outputs SET status = 'confirmed', confirmed_by = a, confirmed_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('report_ai_output_confirmed', 'report_ai_output', p_id::text,
    jsonb_build_object('status', 'draft'), jsonb_build_object('status', 'confirmed', 'confirmed_by', a), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'confirmed');
END $$;
REVOKE ALL ON FUNCTION report_ai_output_confirm(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_output_confirm(uuid, text) TO sham_app;

-- Sends a confirmed output onward (into a scheduled pack or a notice), creator or System Admin only. A draft is refused: a human must confirm
-- generated content before it is sent anywhere. The kill switch and require_confirmation are enforced here too.
CREATE OR REPLACE FUNCTION report_ai_output_send(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record; cfg jsonb := public.report_ai_cfg();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'kill_switch')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Report AI is switched off (kill switch).'));
  END IF;
  SELECT * INTO v FROM public.report_ai_outputs WHERE id = p_id
    AND (created_by = a OR public.app_actor_is_system_admin());
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce((cfg ->> 'require_confirmation')::boolean, true) AND v.status <> 'confirmed' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A human must confirm generated content before it is sent.'));
  END IF;
  IF v.status = 'sent' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The output was already sent.')); END IF;
  UPDATE public.report_ai_outputs SET status = 'sent', sent_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('report_ai_output_sent', 'report_ai_output', p_id::text,
    jsonb_build_object('status', v.status), jsonb_build_object('status', 'sent', 'sent_by', a), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'sent');
END $$;
REVOKE ALL ON FUNCTION report_ai_output_send(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_output_send(uuid, text) TO sham_app;

-- Discards a draft or confirmed output, creator or System Admin only.
CREATE OR REPLACE FUNCTION report_ai_output_discard(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.report_ai_outputs WHERE id = p_id
    AND (created_by = a OR public.app_actor_is_system_admin());
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status NOT IN ('draft', 'confirmed') THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft or confirmed output can be discarded.')); END IF;
  UPDATE public.report_ai_outputs SET status = 'discarded' WHERE id = p_id;
  PERFORM public.log_audit_write('report_ai_output_discarded', 'report_ai_output', p_id::text,
    jsonb_build_object('status', v.status), jsonb_build_object('status', 'discarded'), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'discarded');
END $$;
REVOKE ALL ON FUNCTION report_ai_output_discard(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_output_discard(uuid, text) TO sham_app;

-- The caller's AI outputs (a System Admin sees all); latest first.
CREATE OR REPLACE FUNCTION report_ai_outputs_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb)
    FROM (SELECT o.id, o.feature, o.report_view_id, sv.name AS report_name, o.scope, o.output_text, o.model, o.provider,
                 o.ai_call_id, o.sources, o.status, o.grounding, o.created_by, u.display_name AS created_by_name,
                 o.created_at, o.confirmed_by, o.confirmed_at, o.sent_at
            FROM public.report_ai_outputs o LEFT JOIN public.saved_views sv ON sv.id = o.report_view_id
            JOIN public.users u ON u.id = o.created_by
           WHERE o.created_by = public.app_actor() OR public.app_actor_is_system_admin()
           ORDER BY o.created_at DESC LIMIT 200) q
$$;
REVOKE ALL ON FUNCTION report_ai_outputs_json() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_outputs_json() TO sham_app;

-- Records one anomaly (metric, as-of, observed value, expected band, severity). The alert engine (R1-3)
-- consumes the open high-severity rows as an alert source.
CREATE OR REPLACE FUNCTION report_ai_anomaly_record(p_metric_key text, p_as_of date, p_observed numeric, p_low numeric, p_high numeric, p_severity text, p_ai_output_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); id uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_metric_key IS NULL OR length(btrim(p_metric_key)) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wfe_err1('/metric_key', 'invalid', 'A metric key is 1..120 characters.');
  END IF;
  IF p_severity NOT IN ('info', 'warning', 'high') THEN
    PERFORM public.wfe_err1('/severity', 'invalid', 'Severity is info, warning or high.');
  END IF;
  INSERT INTO public.report_ai_anomalies (metric_key, as_of, observed_value, expected_low, expected_high, severity, ai_output_id, created_by)
  VALUES (btrim(p_metric_key), coalesce(p_as_of, CURRENT_DATE), p_observed, p_low, p_high, p_severity, p_ai_output_id, a)
  RETURNING id INTO id;
  PERFORM public.log_audit_write('report_ai_anomaly_recorded', 'report_ai_anomaly', id::text, NULL,
    jsonb_build_object('metric_key', btrim(p_metric_key), 'observed_value', p_observed, 'severity', p_severity),
    'Anomaly recorded by the early-warning scan.');
  RETURN jsonb_build_object('id', id, 'metric_key', btrim(p_metric_key), 'severity', p_severity, 'status', 'open');
END $$;
REVOKE ALL ON FUNCTION report_ai_anomaly_record(text, date, numeric, numeric, numeric, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_anomaly_record(text, date, numeric, numeric, numeric, text, uuid) TO sham_app;

-- The open anomalies, highest severity first (the alert engine's feed).
CREATE OR REPLACE FUNCTION report_ai_anomalies_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.severity_order, q.created_at DESC), '[]'::jsonb)
    FROM (SELECT a.id, a.metric_key, a.as_of, a.observed_value, a.expected_low, a.expected_high, a.severity, a.status,
                 a.ai_output_id, a.created_at,
                 CASE a.severity WHEN 'high' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END AS severity_order
            FROM public.report_ai_anomalies a WHERE a.status = 'open' ORDER BY severity_order, a.created_at DESC LIMIT 200) q
$$;
REVOKE ALL ON FUNCTION report_ai_anomalies_json() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_anomalies_json() TO sham_app;

-- Acknowledges one open anomaly (a human owns it now).
CREATE OR REPLACE FUNCTION report_ai_anomaly_acknowledge(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.report_ai_anomalies WHERE id = p_id;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status <> 'open' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an open anomaly can be acknowledged.')); END IF;
  UPDATE public.report_ai_anomalies SET status = 'acknowledged', acknowledged_by = a, acknowledged_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('report_ai_anomaly_acknowledged', 'report_ai_anomaly', p_id::text,
    jsonb_build_object('status', 'open'), jsonb_build_object('status', 'acknowledged', 'acknowledged_by', a), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'acknowledged');
END $$;
REVOKE ALL ON FUNCTION report_ai_anomaly_acknowledge(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_anomaly_acknowledge(uuid, text) TO sham_app;

-- Dismisses one open or acknowledged anomaly.
CREATE OR REPLACE FUNCTION report_ai_anomaly_dismiss(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.report_ai_anomalies WHERE id = p_id;
  IF v.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v.status = 'dismissed' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The anomaly is already dismissed.')); END IF;
  UPDATE public.report_ai_anomalies SET status = 'dismissed' WHERE id = p_id;
  PERFORM public.log_audit_write('report_ai_anomaly_dismissed', 'report_ai_anomaly', p_id::text,
    jsonb_build_object('status', v.status), jsonb_build_object('status', 'dismissed'), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'dismissed');
END $$;
REVOKE ALL ON FUNCTION report_ai_anomaly_dismiss(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_anomaly_dismiss(uuid, text) TO sham_app;

-- Links an anomaly to the early-warning output that explains it.
CREATE OR REPLACE FUNCTION report_ai_anomaly_link_output(p_id uuid, p_output_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_ai_anomalies SET ai_output_id = p_output_id WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p_id, 'ai_output_id', p_output_id);
END $$;
REVOKE ALL ON FUNCTION report_ai_anomaly_link_output(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_ai_anomaly_link_output(uuid, uuid) TO sham_app;


-- Ownership, data-reset KEEP and door grants (1670).
DO $$
DECLARE t text; f text; def text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_ai_outputs','report_ai_anomalies'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the access_requests anchor was not found'; END IF;
      def := replace(def, '''access_requests''', '''access_requests'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['report_ai_outputs','report_ai_anomalies'] LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['ai_cfg()','admin_set_ai_config(jsonb,text,integer)','ai_call_begin(text,text,text,integer,text)',
    'report_ai_cfg()','admin_set_report_ai_config(jsonb,text,integer)','report_ai_metric_values(text[])','report_ai_metric_values(text[],integer,date)',
    'report_ai_output_record(text,uuid,jsonb,uuid,text,jsonb,text,text)','report_ai_output_confirm(uuid,text)',
    'report_ai_output_send(uuid,text)','report_ai_output_discard(uuid,text)','report_ai_outputs_json()',
    'report_ai_anomaly_record(text,date,numeric,numeric,numeric,text,uuid)','report_ai_anomalies_json()',
    'report_ai_anomaly_acknowledge(uuid,text)','report_ai_anomaly_dismiss(uuid,text)','report_ai_anomaly_link_output(uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_ai_applied', 'workflow', NULL,
        jsonb_build_object('migration', 1670, 'setting', 'reports.ai',
          'features', ARRAY['report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'],
          'note', 'AI features of the intelligence center: natural-language query through AI Ask, executive summary, anomaly and early warning feeding the alert engine, variance explainer, full AI settings and guardrails, a full audit row per AI output, human confirmation before sending, kill switch. The existing AI system is consumed; no parallel AI is built. Off by default.'),
        'AI features of the intelligence center (migration 1670, R1-11).');

-- The report-AI settings door reads the settings version as the app role.
GRANT EXECUTE ON FUNCTION public.settings_etag(text) TO sham_app;
