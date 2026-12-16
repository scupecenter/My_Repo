-- 9937_ai_ask_settings: the AI-side Ask model tuning + AI governance inside ai.config.
-- Mirror: db/sql/9937_ai_ask_settings.sql (byte-identical). Additive only, stacked on 9588.
-- ai.config.ask holds model tuning only (max_records, max_answer_chars, allow_unanchored,
-- scope_kinds, temperature, system_prompt_extra): the Ask caps, citation requirement, answer
-- language and entry/panel/shortcut visibility live once in ask.features (3210/3240/9940),
-- never duplicated here. ai.config.governance holds evaluation, model
-- registry, prompt/agent versioning, usage analytics, feedback, observability trace, knowledge
-- governance and routing/fallback settings -- every switch OFF by default. Existing configurations
-- without ask/governance objects read the defaults (ai_cfg deep-merges them).
SELECT set_config('app.region_ids', '*', true);

-- The audit rows may name every union feature (ask, ask_memory, semantic_index, the four report features).
ALTER TABLE ai_calls DROP CONSTRAINT IF EXISTS ai_calls_feature_check;
ALTER TABLE ai_calls ADD CONSTRAINT ai_calls_feature_check CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'ask', 'ask_memory', 'semantic_index', 'visual_inspection', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'));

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
  -- The Ask daily cap lives once in ask.features (3210/3240) and is enforced by the Ask module;
  -- the shared per-user/global AI caps below still apply to every feature including ask.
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

-- Governance storage (9937): trace stamp columns on the existing audit + the feedback loop table.
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS trace_id uuid;
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS prompt_version text CHECK (prompt_version IS NULL OR char_length(prompt_version) <= 60);
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS agent_version text CHECK (agent_version IS NULL OR char_length(agent_version) <= 60);
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS prompt_hash text CHECK (prompt_hash IS NULL OR char_length(prompt_hash) <= 64);

CREATE TABLE IF NOT EXISTS public.ai_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES public.ai_calls(id),
  user_id uuid NOT NULL,
  rating text NOT NULL CHECK (rating IN ('up', 'down')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (call_id, user_id)
);
COMMENT ON TABLE public.ai_feedback IS 'AI governance (9937): one up/down rating per user per AI call, only while governance.feedback is on.';
CREATE INDEX IF NOT EXISTS ai_feedback_created_idx ON public.ai_feedback (created_at DESC);
ALTER TABLE public.ai_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_feedback FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_feedback' AND policyname = 'ai_feedback_door') THEN
    CREATE POLICY ai_feedback_door ON public.ai_feedback FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
ALTER TABLE public.ai_feedback OWNER TO pmis_definer;
REVOKE ALL ON public.ai_feedback FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.ai_feedback TO pmis_definer;

CREATE OR REPLACE FUNCTION ai_call_trace(p_id uuid, p_trace jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ai_calls SET trace_id = nullif(p_trace ->> 'trace_id', '')::uuid,
    prompt_version = left(p_trace ->> 'prompt_version', 60),
    agent_version = left(p_trace ->> 'agent_version', 60),
    prompt_hash = left(p_trace ->> 'prompt_hash', 64)
  WHERE id = p_id AND user_id = a AND status = 'running';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

CREATE OR REPLACE FUNCTION ai_feedback_add(p_call_id uuid, p_rating text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_rating NOT IN ('up', 'down') THEN PERFORM public.wfe_err1('/rating', 'invalid', 'The rating is up or down.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_calls WHERE id = p_call_id AND user_id = a) THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.ai_feedback (call_id, user_id, rating, reason)
  VALUES (p_call_id, a, p_rating, nullif(btrim(coalesce(p_reason, '')), ''))
  ON CONFLICT (call_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, reason = EXCLUDED.reason, created_at = clock_timestamp()
  RETURNING id INTO v;
  RETURN jsonb_build_object('id', v, 'call_id', p_call_id, 'rating', p_rating);
END $$;

CREATE OR REPLACE FUNCTION ai_feedback_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('rating', rating) ORDER BY created_at DESC)
                   FROM (SELECT rating, created_at FROM public.ai_feedback ORDER BY created_at DESC LIMIT 1000) z), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_call_trace(uuid,jsonb)', 'ai_feedback_add(uuid,text,text)', 'ai_feedback_summary()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;


INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_ask_settings_applied', 'workflow', NULL, jsonb_build_object('migration', 9937, 'note', 'AI Ask model tuning + AI governance in ai.config (evaluation, registry, versioning, analytics, feedback, trace, knowledge, routing; all off by default), ask off by default.'),
        'Global-comparison gaps (migration 9937): Complete AI Ask settings in ai.config (records, lengths, citations, language, scope, daily cap, temperature, system prompt), ask off by default.');


-- AI five additions (Master 8403-8407), still migration 9937 (unmerged carrier, amended in place):
-- evaluation runs + borderline human-review queue, registry/prompt-version/knowledge/routing
-- settings above, usage/cost/latency fields on the audit read, correction feedback feeding
-- golden-set candidates, and the routing/language/sensitivity stamp on every governed call.
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS routing_reason text CHECK (routing_reason IS NULL OR char_length(routing_reason) <= 500);
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS language text CHECK (language IS NULL OR language IN ('ar', 'en'));
ALTER TABLE public.ai_calls ADD COLUMN IF NOT EXISTS sensitivity text CHECK (sensitivity IS NULL OR sensitivity IN ('public', 'internal', 'sensitive'));
ALTER TABLE public.ai_feedback ADD COLUMN IF NOT EXISTS correction text CHECK (correction IS NULL OR char_length(correction) <= 2000);

CREATE TABLE IF NOT EXISTS public.ai_eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id text CHECK (set_id IS NULL OR char_length(set_id) <= 80),
  set_version text CHECK (set_version IS NULL OR char_length(set_version) <= 60),
  fingerprint text NOT NULL CHECK (char_length(fingerprint) = 64),
  provider text NOT NULL CHECK (provider IN ('local', 'external')),
  model text NOT NULL DEFAULT '' CHECK (char_length(model) <= 120),
  prompt_version text CHECK (prompt_version IS NULL OR char_length(prompt_version) <= 60),
  agent_version text CHECK (agent_version IS NULL OR char_length(agent_version) <= 60),
  total integer NOT NULL CHECK (total >= 0),
  passed integer NOT NULL CHECK (passed >= 0),
  pass_rate numeric NOT NULL CHECK (pass_rate >= 0 AND pass_rate <= 1),
  gate text NOT NULL CHECK (gate IN ('pass', 'fail', 'disabled')),
  borderline boolean NOT NULL DEFAULT false,
  results jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ai_eval_runs IS 'AI governance (9937): one recorded evaluation run over a golden set or ad-hoc cases; results link each case to its ai_calls row; the latest passing run for a candidate fingerprint gates activation.';
CREATE INDEX IF NOT EXISTS ai_eval_runs_fingerprint_idx ON public.ai_eval_runs (fingerprint, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_eval_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.ai_eval_runs(id),
  case_id text NOT NULL CHECK (char_length(case_id) <= 80),
  category text NOT NULL DEFAULT 'custom' CHECK (char_length(category) <= 40),
  call_id uuid REFERENCES public.ai_calls(id),
  failures jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid,
  decision_reason text CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 1000),
  decided_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (run_id, case_id)
);
COMMENT ON TABLE public.ai_eval_reviews IS 'AI governance (9937): borderline evaluation failures queued for human review; one decision per case, audited.';
CREATE INDEX IF NOT EXISTS ai_eval_reviews_status_idx ON public.ai_eval_reviews (status, created_at DESC);

ALTER TABLE public.ai_eval_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_eval_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ai_eval_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_eval_reviews FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_eval_runs' AND policyname = 'ai_eval_runs_door') THEN
    CREATE POLICY ai_eval_runs_door ON public.ai_eval_runs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_eval_reviews' AND policyname = 'ai_eval_reviews_door') THEN
    CREATE POLICY ai_eval_reviews_door ON public.ai_eval_reviews FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
ALTER TABLE public.ai_eval_runs OWNER TO pmis_definer;
ALTER TABLE public.ai_eval_reviews OWNER TO pmis_definer;
REVOKE ALL ON public.ai_eval_runs FROM PUBLIC;
REVOKE ALL ON public.ai_eval_reviews FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.ai_eval_runs, public.ai_eval_reviews TO pmis_definer;

-- The stamp door now also carries the routing reason, language and sensitivity; a null trace id
-- keeps any trace already stamped (version/routing stamps run unsampled).
CREATE OR REPLACE FUNCTION ai_call_trace(p_id uuid, p_trace jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.ai_calls SET trace_id = coalesce(nullif(p_trace ->> 'trace_id', '')::uuid, trace_id),
    prompt_version = coalesce(left(p_trace ->> 'prompt_version', 60), prompt_version),
    agent_version = coalesce(left(p_trace ->> 'agent_version', 60), agent_version),
    prompt_hash = coalesce(left(p_trace ->> 'prompt_hash', 64), prompt_hash),
    routing_reason = coalesce(left(p_trace ->> 'routing_reason', 500), routing_reason),
    language = coalesce(nullif(p_trace ->> 'language', ''), language),
    sensitivity = coalesce(nullif(p_trace ->> 'sensitivity', ''), sensitivity)
  WHERE id = p_id AND user_id = a AND status = 'running';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

DROP FUNCTION IF EXISTS ai_feedback_add(uuid, text, text);
CREATE OR REPLACE FUNCTION ai_feedback_add(p_call_id uuid, p_rating text, p_reason text, p_correction text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_rating NOT IN ('up', 'down') THEN PERFORM public.wfe_err1('/rating', 'invalid', 'The rating is up or down.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ai_calls WHERE id = p_call_id AND user_id = a) THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.ai_feedback (call_id, user_id, rating, reason, correction)
  VALUES (p_call_id, a, p_rating, nullif(btrim(coalesce(p_reason, '')), ''), nullif(btrim(coalesce(p_correction, '')), ''))
  ON CONFLICT (call_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, reason = EXCLUDED.reason,
    correction = EXCLUDED.correction, created_at = clock_timestamp()
  RETURNING id INTO v;
  RETURN jsonb_build_object('id', v, 'call_id', p_call_id, 'rating', p_rating);
END $$;

-- Correction feedback inside its retention window, as golden-set candidates (admin of `ai`).
CREATE OR REPLACE FUNCTION ai_feedback_candidates(p_retention_days integer DEFAULT 365) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  RETURN coalesce((SELECT jsonb_agg(j ORDER BY ts DESC) FROM (
    SELECT f.created_at AS ts, jsonb_build_object('call_id', f.call_id, 'feature', c.feature,
             'prompt_text', c.prompt_text, 'correction', f.correction, 'reason', f.reason) AS j
      FROM public.ai_feedback f JOIN public.ai_calls c ON c.id = f.call_id
     WHERE f.rating = 'down' AND f.correction IS NOT NULL
       AND f.created_at >= now() - make_interval(days => greatest(coalesce(p_retention_days, 365), 1))
     ORDER BY f.created_at DESC LIMIT 200) z), '[]'::jsonb);
END $$;

-- Record one evaluation run; borderline/required-review failures queue for a human (admin of `ai`).
CREATE OR REPLACE FUNCTION ai_eval_run_add(p_run jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v uuid; n integer := 0;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  INSERT INTO public.ai_eval_runs (set_id, set_version, fingerprint, provider, model, prompt_version,
      agent_version, total, passed, pass_rate, gate, borderline, results, created_by)
  VALUES (nullif(p_run ->> 'set_id', ''), nullif(p_run ->> 'set_version', ''), p_run ->> 'fingerprint',
      p_run ->> 'provider', coalesce(left(p_run ->> 'model', 120), ''),
      nullif(p_run ->> 'prompt_version', ''), nullif(p_run ->> 'agent_version', ''),
      (p_run ->> 'total')::int, (p_run ->> 'passed')::int, (p_run ->> 'pass_rate')::numeric,
      p_run ->> 'gate', coalesce((p_run ->> 'borderline')::boolean, false),
      coalesce(p_run -> 'results', '[]'::jsonb), a)
  RETURNING id INTO v;
  IF coalesce((p_run ->> 'review')::boolean, false) THEN
    INSERT INTO public.ai_eval_reviews (run_id, case_id, category, call_id, failures)
    SELECT v, r ->> 'id', coalesce(nullif(r ->> 'category', ''), 'custom'),
           nullif(r ->> 'call_id', '')::uuid, coalesce(r -> 'failures', '[]'::jsonb)
      FROM jsonb_array_elements(coalesce(p_run -> 'results', '[]'::jsonb)) r
     WHERE coalesce((r ->> 'pass')::boolean, false) = false
    ON CONFLICT (run_id, case_id) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  RETURN jsonb_build_object('id', v, 'reviews', n);
END $$;

-- The latest recorded run for one activation-candidate fingerprint (the activation gate reads it).
CREATE OR REPLACE FUNCTION ai_eval_latest(p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.ai_eval_runs%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  SELECT * INTO r FROM public.ai_eval_runs WHERE fingerprint = p_fingerprint ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', r.id, 'gate', r.gate, 'pass_rate', r.pass_rate,
    'borderline', r.borderline, 'created_at', r.created_at);
END $$;

CREATE OR REPLACE FUNCTION ai_eval_reviews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  RETURN coalesce((SELECT jsonb_agg(j ORDER BY ts DESC) FROM (
    SELECT v.created_at AS ts, jsonb_build_object('id', v.id, 'run_id', v.run_id, 'case_id', v.case_id,
             'category', v.category, 'call_id', v.call_id, 'failures', v.failures, 'status', v.status,
             'decided_by', public.wfe_user_ref(v.decided_by), 'decision_reason', v.decision_reason,
             'decided_at', v.decided_at, 'created_at', v.created_at,
             'set_id', r.set_id, 'gate', r.gate, 'pass_rate', r.pass_rate) AS j
      FROM public.ai_eval_reviews v JOIN public.ai_eval_runs r ON r.id = v.run_id
     ORDER BY v.created_at DESC LIMIT 200) z), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION ai_eval_review_decide(p_id uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); v public.ai_eval_reviews%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_decision NOT IN ('approved', 'rejected') THEN PERFORM public.wfe_err1('/decision', 'invalid', 'The decision is approved or rejected.'); END IF;
  UPDATE public.ai_eval_reviews SET status = p_decision, decided_by = a,
    decision_reason = btrim(p_reason), decided_at = clock_timestamp()
  WHERE id = p_id AND status = 'pending' RETURNING * INTO v;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('ai_eval_review_decide', 'ai_eval_review', v.id::text, NULL,
    jsonb_build_object('status', v.status, 'case_id', v.case_id), btrim(p_reason));
  RETURN jsonb_build_object('id', v.id, 'status', v.status, 'case_id', v.case_id);
END $$;

-- The audit page of one day gains the observability fields (duration, trace/version/routing stamps).
CREATE OR REPLACE FUNCTION ai_calls_of_day(p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := coalesce(p_day, now()::date);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  RETURN coalesce((SELECT jsonb_agg(j ORDER BY ts DESC) FROM (
    SELECT c.created_at AS ts, jsonb_build_object('id', c.id, 'feature', c.feature, 'provider', c.provider, 'model', c.model, 'status', c.status, 'error_code', c.error_code,
             'request_bytes', c.request_bytes, 'response_bytes', c.response_bytes, 'created_at', c.created_at, 'finished_at', c.finished_at,
             'duration_ms', CASE WHEN c.finished_at IS NULL THEN NULL ELSE (extract(epoch FROM (c.finished_at - c.created_at)) * 1000)::bigint END,
             'user_id', c.user_id, 'user', public.wfe_user_ref(c.user_id), 'prompt_text', c.prompt_text, 'response_text', c.response_text,
             'trace_id', c.trace_id, 'prompt_version', c.prompt_version, 'agent_version', c.agent_version, 'prompt_hash', c.prompt_hash,
             'routing_reason', c.routing_reason, 'language', c.language, 'sensitivity', c.sensitivity) AS j
      FROM public.ai_calls c WHERE c.created_at >= d::timestamptz AND c.created_at < (d + 1)::timestamptz
      ORDER BY c.created_at DESC LIMIT 200) z), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_feedback_add(uuid,text,text,text)', 'ai_feedback_candidates(integer)',
      'ai_eval_run_add(jsonb)', 'ai_eval_latest(text)', 'ai_eval_reviews()',
      'ai_eval_review_decide(uuid,text,text)', 'ai_calls_of_day(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- data reset: governance audit tables are KEEP, patched in place (0361/1661 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_eval_runs''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''ai_feedback'', ''ai_eval_runs'', ''ai_eval_reviews''');
  END IF;
END $$;

-- data reset: the reset role holds SELECT/UPDATE on the KEEP governance tables (1661 pattern),
-- so a dry-run reset plan can lock and count them; without this the plan refuses (legal-hold suite).
GRANT SELECT, UPDATE ON public.ai_feedback, public.ai_eval_runs, public.ai_eval_reviews TO pmis_reset_owner;
