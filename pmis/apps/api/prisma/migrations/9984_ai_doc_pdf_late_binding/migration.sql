-- 9984_ai_doc_pdf_late_binding: late binding for 9733_ai_doc_pdf_feature (carrier #3804).
-- Mirror: db/sql/9984_ai_doc_pdf_late_binding.sql (kept identical to prisma/migrations/9984_ai_doc_pdf_late_binding/migration.sql).
--
-- WHY. Migrations apply in lexicographic name order (migration-reservations.md, 2026-12-14), so
-- 9733 replays before 9734/9735/9937/9970, which redefine ai_cfg / admin_set_ai_config /
-- ai_call_begin and the ai_calls feature check without doc_pdf. On a fresh install the final
-- definitions would therefore refuse the doc_pdf switch the code sends. This migration sorts
-- after all of them and installs the union once: the widened ai_calls feature check and the
-- 9970 shared functions plus doc_pdf (default off; doc_pdf needs doc_reading on, refused in
-- the same save and again at call time). No new table, role, grant or default.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.ai_calls') IS NOT NULL THEN
    ALTER TABLE public.ai_calls DROP CONSTRAINT IF EXISTS ai_calls_feature_check;
    ALTER TABLE public.ai_calls ADD CONSTRAINT ai_calls_feature_check CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'doc_pdf', 'ask', 'ask_memory', 'semantic_index', 'visual_inspection', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ai_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000, "embeddings_model": ""}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000, "embeddings_model": ""}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false, "doc_pdf": false, "ask": false, "ask_memory": false, "semantic_index": false, "visual_inspection": false, "report_summary": false, "report_anomaly": false, "report_variance": false, "report_nl_query": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": [], "retention_days": 365, "ask": {"max_records": 0, "max_answer_chars": 8000, "allow_unanchored": true, "scope_kinds": [], "temperature": 0.2, "system_prompt_extra": ""}, "governance": {"evaluation": {"enabled": false, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": false, "borderline_margin": 0.1, "require_human_review": false, "golden_sets": []}, "registry": {"enabled": false, "require_approved": false, "approved_models": [], "blocked_models": [], "entries": []}, "versioning": {"enabled": false, "prompt_version": "v1", "agent_version": "v1", "prompt_versions": []}, "analytics": {"enabled": false, "group_by": "feature", "alert_error_rate": 0, "alert_daily_cost": 0, "alert_latency_p95_ms": 0, "alert_min_calls": 1}, "feedback": {"enabled": false, "require_reason_for_negative": true, "min_rating_count": 1, "allow_correction": true, "feed_eval": true, "retention_days": 365}, "observability": {"enabled": false, "sample_rate": 1, "include_prompt_hash": false}, "knowledge": {"enabled": false, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": false, "deindex_on_expiry": true, "citation_freshness": true, "stale_after_days": 90, "sources": []}, "routing": {"enabled": false, "strategy": "configured", "fallback_chain": [], "max_attempts": 2, "sensitive_local_only": true, "rules": []}, "capabilities": {"enabled": false, "enforced": false, "switches": {"qc": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "automation": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "operations_manager": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "contracts": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "meetings": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "images": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "scheduling": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "finance": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "training": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "monitoring": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "writing": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}}}, "automation": {"enabled": false, "mode": "simulate", "max_actions_per_hour": 20, "require_approval_high_impact": true, "idempotency_required": true}}, "memory": {"session_ttl_hours": 24, "max_turns": 50, "max_sessions": 20, "context_turns": 10, "context_chars": 6000, "emergency_stop": false, "context_max_selection": 100, "clarification_enabled": true, "proposals_enabled": true}}'::jsonb;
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

CREATE OR REPLACE FUNCTION public.admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; known text[] := ARRAY['access','provider','providers','external_allowed','fallback','features','per_user_daily','global_daily','keep_text','redact','retention_days','ask','governance','memory'];
        feats text[] := ARRAY['draft_text','summarize','nl_search','data_quality','doc_reading','doc_pdf','ask','ask_memory','semantic_index','visual_inspection','report_summary','report_anomaly','report_variance','report_nl_query']; prov text; p jsonb;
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
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {access off|read|read_write, provider local|external, providers {local, external} each {endpoint_url (http(s) URL or empty), models (at most 20 names), default_model (empty or one of models), timeout_ms 3000..120000, embeddings_model (a model name or empty)}, external_allowed, fallback, features {draft_text, summarize, nl_search, data_quality, doc_reading, doc_pdf, ask, ask_memory, semantic_index, visual_inspection, report_summary, report_anomaly, report_variance, report_nl_query}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts), retention_days 7..3650, ask {max_records 0..10000 (0 = the reader cap), max_answer_chars 200..100000, allow_unanchored, scope_kinds (at most 20), temperature 0..2, system_prompt_extra up to 2000 chars}, governance {evaluation, registry, versioning, analytics, feedback, observability, knowledge, routing, capabilities, automation} each an object with an enabled boolean (all off by default), memory {session_ttl_hours, max_turns, max_sessions, context_turns, context_chars, emergency_stop, context_max_selection, clarification_enabled, proposals_enabled}}.');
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
  IF coalesce((p_body -> 'features' ->> 'doc_pdf')::boolean, false) AND NOT coalesce((p_body -> 'features' ->> 'doc_reading')::boolean, false) THEN
    PERFORM public.wfe_err1('/features/doc_pdf', 'invalid', 'PDF reading needs document reading: switch doc_reading on with it, or switch doc_pdf off.');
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
  -- Keep the stored write block a connection save does not send (9941/9945 preservation).
  UPDATE public.settings SET value = p_body || coalesce((SELECT jsonb_object_agg(k, cur -> k) FROM unnest(ARRAY['write']) k WHERE cur ? k AND NOT (p_body ? k)), '{}'::jsonb), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  res := public.ai_state();
  PERFORM public.log_audit_write('ai_config_update', 'setting', 'ai.config', cur, public.ai_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- Central notification catalogue kinds (12234): wrap the catalogue as it stands here unless
-- it already carries the visual kinds, de-duplicated by code, and normalise every row to
-- the eight channels of 9623 (the six extra channels off unless a row switches one on), so
-- a kind added by a later carrier can never drop the matrix channels. Dynamic SQL because the wrapped
-- core only exists once the rename below has run.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('notif_catalogue_extra_12234' IN def) = 0 THEN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notif_catalogue_core_9970' AND pronamespace = 'public'::regnamespace) THEN
      DROP FUNCTION public.notif_catalogue_core_9970();
    END IF;
    ALTER FUNCTION public.notif_catalogue() RENAME TO notif_catalogue_core_9970;
    EXECUTE $fn$

CREATE OR REPLACE FUNCTION public.ai_call_begin(p_feature text, p_provider text, p_model text, p_request_bytes integer, p_prompt text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); keep boolean; v uuid;
BEGIN
  -- grant-gate: signed-in actor, feature switch and ai view right checked below; the row written is the caller's own audit row.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'access') = 'off' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF p_feature IS NULL OR p_feature NOT IN ('draft_text','summarize','nl_search','data_quality','doc_reading','doc_pdf','ask','ask_memory','semantic_index','visual_inspection','report_summary','report_anomaly','report_variance','report_nl_query')
     OR NOT coalesce((c -> 'features' ->> p_feature)::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This AI feature is switched off.'));
  END IF;
  IF p_feature = 'doc_pdf' AND NOT coalesce((c -> 'features' ->> 'doc_reading')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This AI feature is switched off.'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'view') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to use AI features.')); END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  IF p_provider = 'external' AND NOT coalesce((c ->> 'external_allowed')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The external provider is locked (external_allowed is off); no data leaves the network.'));
  END IF;
  IF ((SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = a) >= (c ->> 'per_user_daily')::int
     OR (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now())) >= (c ->> 'global_daily')::int) THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('detail', 'The daily AI limit is reached.'));
  END IF;
  keep := coalesce((c ->> 'keep_text')::boolean, false);
  INSERT INTO public.ai_calls (user_id, feature, provider, model, request_bytes, prompt_text)
  VALUES (a, p_feature, p_provider, coalesce(left(p_model, 120), ''), greatest(coalesce(p_request_bytes, 0), 0), CASE WHEN keep THEN left(p_prompt, 100000) END)
  RETURNING id INTO v;
  RETURN v;
END $$;
ALTER FUNCTION public.ai_call_begin(text, text, text, integer, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ai_call_begin(text, text, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_call_begin(text, text, text, integer, text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_state(), public.ai_cfg(),
      public.admin_set_ai_config(jsonb, text, integer),
      public.ai_call_begin(text, text, text, integer, text) TO pmis_app;
  END IF;
END $$;
