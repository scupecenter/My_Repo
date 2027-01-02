-- ---------------------------------------------------------------------------------------------------------------------
-- 12234_ai_visual_inspection: ISDP-09 - AI visual inspection as a human reviewer's assistant, first and only.
-- Mirror: db/sql/12234_ai_visual_inspection.sql (kept identical to prisma/migrations/12234_ai_visual_inspection/migration.sql).
-- Stacked on the AI carrier #3811 (9734 ask memory, 9735 semantic index); the one AI system is consumed, no parallel AI.
--
-- WHAT. With the visual_inspection feature switch on (ai.config features, default off like every feature) a signed-in
-- caller with the ai view right and sites view in the region can ask the vision model to DRAFT findings over quality
-- photos (document_files / document_slots), a site, a work-order task and a key-control-point code. The draft carries
-- findings with evidence and confidence, a diff against the checklist and its sources. A person then approves or
-- rejects the DRAFT. Approving settles only the draft: it never accepts the photo, the slot or the task, never sends
-- anything onward and never deletes anything (auto_accepted is always false). Images are never stored.
--
--   * ai_visual_inspections: one row per request/draft (requested -> draft -> approved|rejected, or expired).
--     Door table: RLS enable + force, definer-only policy, dual REVOKE guards in app_grants.sql, data-reset wipe,
--     pmis_reset_owner SELECT+DELETE.
--   * ai.visual guarded setting (9587 pattern): scope kinds, vision model override, image limits, minimum
--     confidence, retention, draft TTL, daily cost cap + per-call cost, external lock, emergency stop,
--     auto-request on photo upload, reviewer notifications, maker-checker, escalation hours.
--     PUT /settings/ai/visual with reason, If-Match, step-up, audit ai_visual_update.
--   * Doors: ai_visual_cfg / admin_set_ai_visual / ai_visual_status (settings), ai_visual_request /
--     ai_visual_record_draft / ai_visual_list / ai_visual_get / ai_visual_decide / ai_visual_stats /
--     ai_visual_cost_today (the review queue, region-membership scoped), ai_visual_tick (job context only:
--     expire, escalate once, retention purge of drafts only).
--   * Trigger: a new image document_file queues a requested row while auto_request_on_photo is on (the model
--     still runs only when a person opens it; nothing is decided by the trigger).
--   * Central notifications (notify_emit): ai_visual_draft, ai_visual_decided, ai_visual_escalated.
--   * job_registry: ai_visual_retention (daily).
-- No existing role, grant or default changes; every switch defaults off.
-- Lexicographic order: 12234 replays BEFORE 1661 (ai_calls), 9639 (settings_registry) and the
-- later ai_cfg/admin_set_ai_config/ai_call_begin/ai_state/notif_catalogue definers on a fresh
-- install, so every reference to those objects is guarded here and late-bound in
-- 9970_ai_visual_late_binding (the 9796/12230 pattern). On an existing install this file
-- applies last and every guarded step runs here; 9970 then finds them already in place.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.ai_visual_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'draft', 'approved', 'rejected', 'expired')),
  requested_by uuid NOT NULL REFERENCES public.users(id),
  region_id integer NOT NULL,
  site_id uuid REFERENCES public.sites(id),
  task_id uuid REFERENCES public.task_instances(id),
  slot_id uuid REFERENCES public.document_slots(id),
  document_file_id uuid REFERENCES public.document_files(id),
  quality_ref text CHECK (quality_ref IS NULL OR char_length(quality_ref) BETWEEN 1 AND 200),
  kcp_code text CHECK (kcp_code IS NULL OR char_length(kcp_code) BETWEEN 1 AND 120),
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array'),
  summary text CHECK (summary IS NULL OR char_length(summary) <= 4000),
  findings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(findings) = 'array'),
  diff jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(diff) = 'array'),
  sources jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array'),
  overall_confidence numeric CHECK (overall_confidence IS NULL OR overall_confidence BETWEEN 0 AND 1),
  low_confidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(low_confidence) = 'array'),
  call_id uuid,
  provider text CHECK (provider IS NULL OR provider IN ('local', 'external')),
  model text CHECK (model IS NULL OR char_length(model) <= 120),
  cost_estimate numeric NOT NULL DEFAULT 0 CHECK (cost_estimate >= 0),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decision_reason text CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 1000),
  escalated_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_visual_decision_shape CHECK (
    (status IN ('approved', 'rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
    OR (status NOT IN ('approved', 'rejected') AND decided_by IS NULL AND decided_at IS NULL))
);
CREATE INDEX ai_visual_queue_idx ON public.ai_visual_inspections (status, region_id, created_at);
CREATE INDEX ai_visual_site_idx ON public.ai_visual_inspections (site_id, created_at DESC);
CREATE INDEX ai_visual_task_idx ON public.ai_visual_inspections (task_id, created_at DESC);
CREATE INDEX ai_visual_file_idx ON public.ai_visual_inspections (document_file_id, created_at DESC);

ALTER TABLE public.ai_visual_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_visual_inspections FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_visual_inspections_definer ON public.ai_visual_inspections TO pmis_definer USING (true) WITH CHECK (true);

COMMENT ON TABLE public.ai_visual_inspections IS '12234 (ISDP-09): AI visual-inspection requests and drafts for human review. A draft never accepts a photo or task; a person approves or rejects the draft only. Images are never stored.';

-- The audit rows may name the new feature. Lexicographic migration order runs
-- 12234 before 1661_ai_foundation creates ai_calls on a fresh database, so the
-- foreign key and the feature check are added only when ai_calls already exists
-- (an existing install applying 12234 last); on a fresh database 9937, which
-- runs after ai_calls exists, carries visual_inspection in its final check.
DO $$ BEGIN
  IF to_regclass('public.ai_calls') IS NOT NULL THEN
    ALTER TABLE public.ai_visual_inspections ADD CONSTRAINT ai_visual_inspections_call_id_fkey FOREIGN KEY (call_id) REFERENCES public.ai_calls(id);
    ALTER TABLE public.ai_calls DROP CONSTRAINT IF EXISTS ai_calls_feature_check;
    ALTER TABLE public.ai_calls ADD CONSTRAINT ai_calls_feature_check CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'ask', 'ask_memory', 'semantic_index', 'visual_inspection', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'));
  END IF;
END $$;


CREATE OR REPLACE FUNCTION public.ai_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000, "embeddings_model": ""}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000, "embeddings_model": ""}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false, "ask": false, "ask_memory": false, "semantic_index": false, "visual_inspection": false, "report_summary": false, "report_anomaly": false, "report_variance": false, "report_nl_query": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": [], "retention_days": 365, "ask": {"max_records": 0, "max_answer_chars": 8000, "allow_unanchored": true, "scope_kinds": [], "temperature": 0.2, "system_prompt_extra": ""}, "governance": {"evaluation": {"enabled": false, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": false, "borderline_margin": 0.1, "require_human_review": false, "golden_sets": []}, "registry": {"enabled": false, "require_approved": false, "approved_models": [], "blocked_models": [], "entries": []}, "versioning": {"enabled": false, "prompt_version": "v1", "agent_version": "v1", "prompt_versions": []}, "analytics": {"enabled": false, "group_by": "feature", "alert_error_rate": 0, "alert_daily_cost": 0, "alert_latency_p95_ms": 0, "alert_min_calls": 1}, "feedback": {"enabled": false, "require_reason_for_negative": true, "min_rating_count": 1, "allow_correction": true, "feed_eval": true, "retention_days": 365}, "observability": {"enabled": false, "sample_rate": 1, "include_prompt_hash": false}, "knowledge": {"enabled": false, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": false, "deindex_on_expiry": true, "citation_freshness": true, "stale_after_days": 90, "sources": []}, "routing": {"enabled": false, "strategy": "configured", "fallback_chain": [], "max_attempts": 2, "sensitive_local_only": true, "rules": []}, "capabilities": {"enabled": false, "enforced": false, "switches": {"qc": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "automation": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "operations_manager": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "contracts": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "meetings": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "images": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "scheduling": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "finance": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "training": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "monitoring": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "writing": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}}}, "automation": {"enabled": false, "mode": "simulate", "max_actions_per_hour": 20, "require_approval_high_impact": true, "idempotency_required": true}}, "memory": {"session_ttl_hours": 24, "max_turns": 50, "max_sessions": 20, "context_turns": 10, "context_chars": 6000, "emergency_stop": false, "context_max_selection": 100, "clarification_enabled": true, "proposals_enabled": true}}'::jsonb;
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
        feats text[] := ARRAY['draft_text','summarize','nl_search','data_quality','doc_reading','ask','ask_memory','semantic_index','visual_inspection','report_summary','report_anomaly','report_variance','report_nl_query']; prov text; p jsonb;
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
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {access off|read|read_write, provider local|external, providers {local, external} each {endpoint_url (http(s) URL or empty), models (at most 20 names), default_model (empty or one of models), timeout_ms 3000..120000, embeddings_model (a model name or empty)}, external_allowed, fallback, features {draft_text, summarize, nl_search, data_quality, doc_reading, ask, ask_memory, semantic_index, visual_inspection, report_summary, report_anomaly, report_variance, report_nl_query}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts), retention_days 7..3650, ask {max_records 0..10000 (0 = the reader cap), max_answer_chars 200..100000, allow_unanchored, scope_kinds (at most 20), temperature 0..2, system_prompt_extra up to 2000 chars}, governance {evaluation, registry, versioning, analytics, feedback, observability, knowledge, routing, capabilities, automation} each an object with an enabled boolean (all off by default), memory {session_ttl_hours, max_turns, max_sessions, context_turns, context_chars, emergency_stop, context_max_selection, clarification_enabled, proposals_enabled}}.');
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
  -- Keep the stored write block a connection save does not send (9941/9945 preservation).
  UPDATE public.settings SET value = p_body || coalesce((SELECT jsonb_object_agg(k, cur -> k) FROM unnest(ARRAY['write']) k WHERE cur ? k AND NOT (p_body ? k)), '{}'::jsonb), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  res := public.ai_state();
  PERFORM public.log_audit_write('ai_config_update', 'setting', 'ai.config', cur, public.ai_cfg(), btrim(p_reason));
  RETURN res;
END $$;



-- ai.visual: the visual-inspection settings (9587 guarded-setting pattern, 9735 semantic shape).
-- The registry row is guarded (12230 pattern): 12234 replays before the registry (9639) on a
-- fresh install; 9970 declares the key there, and on an existing install this insert runs.
INSERT INTO settings (key, value, description, updated_at)
VALUES ('ai.visual', '{"scope_kinds": ["quality_photo", "site", "task", "kcp"], "model": "", "max_images": 4, "max_image_mb": 10, "min_confidence": 0.6, "retention_days": 365, "draft_ttl_days": 30, "daily_cost_cap": 0, "cost_per_call": 0, "cost_unit": "USD", "allow_external": false, "emergency_stop": false, "auto_request_on_photo": false, "notify_reviewers": true, "require_different_reviewer": true, "escalation_hours": 48}'::jsonb,
        'AI visual inspection (12234, ISDP-09): scope, vision model, image limits, confidence, retention, cost cap, external lock, emergency stop and review rules. Changed only through admin_set_ai_visual.', now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.visual', 'ai', 'object', '{"scope_kinds": ["quality_photo", "site", "task", "kcp"], "model": "", "max_images": 4, "max_image_mb": 10, "min_confidence": 0.6, "retention_days": 365, "draft_ttl_days": 30, "daily_cost_cap": 0, "cost_per_call": 0, "cost_unit": "USD", "allow_external": false, "emergency_stop": false, "auto_request_on_photo": false, "notify_reviewers": true, "require_different_reviewer": true, "escalation_hours": 48}'::jsonb, 'admin_set_ai_visual', '/settings/ai', 'AI visual inspection (migration 12234): the human-first photo review assistant settings.',
   'settings registry ai visual (12234): key seeded by 12234, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["scope_kinds","model","max_images","max_image_mb","min_confidence","retention_days","draft_ttl_days","daily_cost_cap","cost_per_call","cost_unit","allow_external","emergency_stop","auto_request_on_photo","notify_reviewers","require_different_reviewer","escalation_hours"]}'::jsonb, '{"control":"json","section":"ai","label_en":"AI visual inspection","label_ar":"الفحص البصري بالذكاء الاصطناعي","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"/settings/ai/visual","en":"AI visual inspection settings","ar":"إعدادات الفحص البصري"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

DROP TRIGGER IF EXISTS b_settings_ai_visual ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_visual_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_visual_delete ON settings;
CREATE TRIGGER b_settings_ai_visual BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ai.visual') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_visual_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.visual' OR NEW.key = 'ai.visual') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_visual_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.visual') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.ai_visual_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"scope_kinds": ["quality_photo", "site", "task", "kcp"], "model": "", "max_images": 4, "max_image_mb": 10, "min_confidence": 0.6, "retention_days": 365, "draft_ttl_days": 30, "daily_cost_cap": 0, "cost_per_call": 0, "cost_unit": "USD", "allow_external": false, "emergency_stop": false, "auto_request_on_photo": false, "notify_reviewers": true, "require_different_reviewer": true, "escalation_hours": 48}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT value INTO v FROM public.settings WHERE key = 'ai.visual';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_ai_visual(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; kinds text[] := ARRAY['quality_photo','site','task','kcp'];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('scope_kinds','model','max_images','max_image_mb','min_confidence','retention_days','draft_ttl_days','daily_cost_cap','cost_per_call','cost_unit','allow_external','emergency_stop','auto_request_on_photo','notify_reviewers','require_different_reviewer','escalation_hours'))
     OR jsonb_typeof(p_body -> 'scope_kinds') <> 'array'
     OR jsonb_array_length(p_body -> 'scope_kinds') NOT BETWEEN 1 AND 4
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'scope_kinds') e WHERE e <> ALL (kinds))
     OR jsonb_typeof(p_body -> 'model') <> 'string' OR char_length(p_body ->> 'model') > 120
     OR jsonb_typeof(p_body -> 'max_images') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'max_images') = 'number' THEN (p_body ->> 'max_images')::int END) NOT BETWEEN 1 AND 4
     OR jsonb_typeof(p_body -> 'max_image_mb') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'max_image_mb') = 'number' THEN (p_body ->> 'max_image_mb')::int END) NOT BETWEEN 1 AND 10
     OR jsonb_typeof(p_body -> 'min_confidence') <> 'number' OR coalesce(CASE WHEN jsonb_typeof(p_body -> 'min_confidence') = 'number' THEN (p_body ->> 'min_confidence')::numeric END, -1) NOT BETWEEN 0 AND 1
     OR jsonb_typeof(p_body -> 'retention_days') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'retention_days') = 'number' THEN (p_body ->> 'retention_days')::int END) NOT BETWEEN 7 AND 3650
     OR jsonb_typeof(p_body -> 'draft_ttl_days') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'draft_ttl_days') = 'number' THEN (p_body ->> 'draft_ttl_days')::int END) NOT BETWEEN 1 AND 365
     OR jsonb_typeof(p_body -> 'daily_cost_cap') <> 'number' OR coalesce(CASE WHEN jsonb_typeof(p_body -> 'daily_cost_cap') = 'number' THEN (p_body ->> 'daily_cost_cap')::numeric END, -1) NOT BETWEEN 0 AND 1000000
     OR jsonb_typeof(p_body -> 'cost_per_call') <> 'number' OR coalesce(CASE WHEN jsonb_typeof(p_body -> 'cost_per_call') = 'number' THEN (p_body ->> 'cost_per_call')::numeric END, -1) NOT BETWEEN 0 AND 10000
     OR jsonb_typeof(p_body -> 'cost_unit') <> 'string' OR char_length(p_body ->> 'cost_unit') NOT BETWEEN 1 AND 10
     OR jsonb_typeof(p_body -> 'allow_external') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_body -> 'emergency_stop') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_body -> 'auto_request_on_photo') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_body -> 'notify_reviewers') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_body -> 'require_different_reviewer') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_body -> 'escalation_hours') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'escalation_hours') = 'number' THEN (p_body ->> 'escalation_hours')::int END) NOT BETWEEN 1 AND 720 THEN
    PERFORM public.wfe_err1('/visual', 'invalid', 'The visual settings are {scope_kinds subset of quality_photo|site|task|kcp, model up to 120 chars (empty = provider default), max_images 1..4, max_image_mb 1..10, min_confidence 0..1, retention_days 7..3650, draft_ttl_days 1..365, daily_cost_cap and cost_per_call >= 0, cost_unit, allow_external, emergency_stop, auto_request_on_photo, notify_reviewers, require_different_reviewer booleans, escalation_hours 1..720}.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'ai.visual' FOR UPDATE;
  cur := public.ai_visual_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.visual') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the visual configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.visual';
  res := public.ai_visual_status();
  PERFORM public.log_audit_write('ai_visual_update', 'setting', 'ai.visual', cur, public.ai_visual_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- The shared gate: signed-in actor, AI not off, the feature switch on, emergency stop off, ai view right.
-- Region membership is checked per row by the doors below (wf_actor_regions('sites','view'); NULL = all regions).
CREATE OR REPLACE FUNCTION public.ai_visual_gate() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); v jsonb := public.ai_visual_cfg();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'access') = 'off' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF NOT coalesce((c -> 'features' ->> 'visual_inspection')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Visual inspection is switched off.'));
  END IF;
  IF coalesce((v ->> 'emergency_stop')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Visual inspection is stopped by the emergency stop.'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'view') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to use AI features.')); END IF;
  RETURN a;
END $$;

CREATE OR REPLACE FUNCTION public.ai_visual_row_json(r public.ai_visual_inspections) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_jsonb(r) || jsonb_build_object(
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = r.site_id),
    'task_code', (SELECT td.code FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id WHERE t.id = r.task_id),
    'photo_name', (SELECT f.original_name FROM public.document_files f WHERE f.id = r.document_file_id),
    'human_decision_required', r.status IN ('requested', 'draft'),
    'auto_accepted', false)
$$;

CREATE OR REPLACE FUNCTION public.ai_visual_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.ai_visual_cfg(), 'version', public.settings_etag('ai.visual'),
    'counts', coalesce((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*)::int AS n FROM public.ai_visual_inspections GROUP BY status) x), '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.ai_visual_cost_today() RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ai_visual_gate();
  RETURN coalesce((SELECT sum(cost_estimate) FROM public.ai_visual_inspections WHERE created_at >= date_trunc('day', now())), 0);
END $$;

-- Register one request. Relations are validated against each other and the caller's region membership;
-- a reference outside the caller's scope reads as not found, so existence is not leaked.
CREATE OR REPLACE FUNCTION public.ai_visual_request(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_visual_gate(); v jsonb := public.ai_visual_cfg(); regs int[];
  v_site uuid := nullif(p_body ->> 'site_id', '')::uuid;
  v_task uuid := nullif(p_body ->> 'task_id', '')::uuid;
  v_slot uuid := nullif(p_body ->> 'slot_id', '')::uuid;
  v_file uuid := nullif(p_body ->> 'document_file_id', '')::uuid;
  v_region integer := nullif(p_body ->> 'region_id', '')::int;
  s public.sites%ROWTYPE; t public.task_instances%ROWTYPE; ds public.document_slots%ROWTYPE; f public.document_files%ROWTYPE;
  r public.ai_visual_inspections%ROWTYPE;
BEGIN
  -- grant-gate: ai_visual_gate() above (actor, feature, emergency stop, ai view); region membership checked below.
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR jsonb_typeof(p_body -> 'checklist') <> 'array' OR jsonb_array_length(p_body -> 'checklist') NOT BETWEEN 1 AND 100 THEN
    PERFORM public.wfe_err1('/checklist', 'invalid', 'A checklist of 1..100 items is required.');
  END IF;
  IF v_file IS NOT NULL OR v_slot IS NOT NULL THEN
    IF NOT (v -> 'scope_kinds' @> '["quality_photo"]'::jsonb) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Quality photos are outside the visual-inspection scope.')); END IF;
  END IF;
  IF v_site IS NOT NULL AND NOT (v -> 'scope_kinds' @> '["site"]'::jsonb) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Sites are outside the visual-inspection scope.')); END IF;
  IF v_task IS NOT NULL AND NOT (v -> 'scope_kinds' @> '["task"]'::jsonb) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Work orders are outside the visual-inspection scope.')); END IF;
  IF nullif(btrim(coalesce(p_body ->> 'kcp_code', '')), '') IS NOT NULL AND NOT (v -> 'scope_kinds' @> '["kcp"]'::jsonb) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Key control points are outside the visual-inspection scope.')); END IF;
  IF v_file IS NOT NULL THEN
    SELECT * INTO f FROM public.document_files WHERE id = v_file;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such quality photo.')); END IF;
    v_slot := coalesce(v_slot, f.slot_id);
    IF f.slot_id IS DISTINCT FROM v_slot THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The photo does not belong to the slot.')); END IF;
  END IF;
  IF v_slot IS NOT NULL THEN
    SELECT * INTO ds FROM public.document_slots WHERE id = v_slot;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such document slot.')); END IF;
    v_task := coalesce(v_task, ds.task_id);
    v_site := coalesce(v_site, ds.site_id);
    v_region := coalesce(v_region, ds.region_id);
    IF ds.task_id IS DISTINCT FROM v_task OR ds.site_id IS DISTINCT FROM v_site THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The slot does not belong to the task/site.'));
    END IF;
  END IF;
  IF v_task IS NOT NULL THEN
    SELECT * INTO t FROM public.task_instances WHERE id = v_task;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such work order.')); END IF;
    v_site := coalesce(v_site, t.site_id);
    v_region := coalesce(v_region, t.region_id);
    IF t.site_id IS DISTINCT FROM v_site THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The work order does not belong to the site.')); END IF;
  END IF;
  IF v_site IS NOT NULL THEN
    SELECT * INTO s FROM public.sites WHERE id = v_site;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such site.')); END IF;
    v_region := coalesce(v_region, s.region_id);
  END IF;
  IF v_region IS NULL THEN PERFORM public.wfe_err1('/region_id', 'invalid', 'A site, work order, slot, photo or region is required.'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (v_region = ANY (regs)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Outside your region scope.'));
  END IF;
  INSERT INTO public.ai_visual_inspections
    (requested_by, region_id, site_id, task_id, slot_id, document_file_id, quality_ref, kcp_code, checklist, expires_at)
  VALUES (a, v_region, v_site, v_task, v_slot, v_file,
    nullif(btrim(coalesce(p_body ->> 'quality_ref', '')), ''), nullif(btrim(coalesce(p_body ->> 'kcp_code', '')), ''),
    p_body -> 'checklist', now() + make_interval(days => coalesce((v ->> 'draft_ttl_days')::int, 30)))
  RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_visual_request', 'ai_visual_inspection', r.id::text, NULL,
    jsonb_build_object('region_id', r.region_id, 'site_id', r.site_id, 'task_id', r.task_id, 'document_file_id', r.document_file_id, 'kcp_code', r.kcp_code), '');
  RETURN public.ai_visual_row_json(r);
END $$;

-- Store the model's draft. Only the requester, only while requested/draft; the row stays a draft for a person.
CREATE OR REPLACE FUNCTION public.ai_visual_record_draft(p_id uuid, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_visual_gate(); v jsonb := public.ai_visual_cfg(); r public.ai_visual_inspections%ROWTYPE; recipients uuid[];
BEGIN
  -- grant-gate: ai_visual_gate() above, plus the requester check below.
  SELECT * INTO r FROM public.ai_visual_inspections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.requested_by <> a THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such inspection.')); END IF;
  IF r.status NOT IN ('requested', 'draft') THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a requested or draft inspection can take a draft.')); END IF;
  IF coalesce(p_body ->> 'provider', '') = 'external' AND NOT coalesce((v ->> 'allow_external')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The external provider is not allowed for visual inspection.'));
  END IF;
  UPDATE public.ai_visual_inspections SET
    status = 'draft', summary = left(p_body ->> 'summary', 4000),
    findings = coalesce(p_body -> 'findings', '[]'::jsonb), diff = coalesce(p_body -> 'diff', '[]'::jsonb),
    sources = coalesce(p_body -> 'sources', '[]'::jsonb),
    overall_confidence = nullif(p_body ->> 'overall_confidence', '')::numeric,
    low_confidence = coalesce(p_body -> 'low_confidence', '[]'::jsonb),
    call_id = nullif(p_body ->> 'call_id', '')::uuid, provider = nullif(p_body ->> 'provider', ''),
    model = nullif(p_body ->> 'model', ''), cost_estimate = coalesce((p_body ->> 'cost_estimate')::numeric, 0),
    expires_at = now() + make_interval(days => coalesce((v ->> 'draft_ttl_days')::int, 30)),
    updated_at = clock_timestamp()
  WHERE id = r.id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_visual_draft', 'ai_visual_inspection', r.id::text, NULL,
    jsonb_build_object('call_id', r.call_id, 'overall_confidence', r.overall_confidence, 'auto_accepted', false), '');
  IF coalesce((v ->> 'notify_reviewers')::boolean, true) THEN
    recipients := ARRAY[r.requested_by] || coalesce((SELECT array_agg(x) FROM public.notify_admin_ids() x WHERE x <> r.requested_by), ARRAY[]::uuid[]);
    PERFORM public.notify_emit(recipients, 'ai_visual_draft', 'AI visual-inspection draft ready for human review',
      coalesce(r.summary, ''), '/ai?tab=visual', r.task_id, r.region_id, 'ai', 'none', NULL);
  END IF;
  RETURN public.ai_visual_row_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai_visual_list(p_status text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_visual_gate(); regs int[] := public.wf_actor_regions('sites', 'view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(public.ai_visual_row_json(x) ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.ai_visual_inspections
          WHERE (p_status IS NULL OR status = p_status)
            AND (regs IS NULL OR region_id = ANY (regs))
          ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 200)) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ai_visual_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_visual_gate(); regs int[] := public.wf_actor_regions('sites', 'view'); r public.ai_visual_inspections%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.ai_visual_inspections WHERE id = p_id;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (r.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such inspection.'));
  END IF;
  RETURN public.ai_visual_row_json(r);
END $$;

-- A person settles the DRAFT. This never accepts the photo/slot/task and never sends or deletes anything.
CREATE OR REPLACE FUNCTION public.ai_visual_decide(p_id uuid, p_decision text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_visual_gate(); v jsonb := public.ai_visual_cfg(); regs int[] := public.wf_actor_regions('sites', 'view');
  r public.ai_visual_inspections%ROWTYPE;
BEGIN
  -- grant-gate: ai_visual_gate() above, region membership and maker-checker below.
  IF p_decision NOT IN ('approved', 'rejected') THEN PERFORM public.wfe_err1('/decision', 'invalid', 'The decision is approved or rejected.'); END IF;
  IF p_decision = 'rejected' AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wfe_err1('/reason', 'invalid', 'A rejection needs a reason.');
  END IF;
  SELECT * INTO r FROM public.ai_visual_inspections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (r.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such inspection.'));
  END IF;
  IF r.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft can be decided.')); END IF;
  IF coalesce((v ->> 'require_different_reviewer')::boolean, true) AND r.requested_by = a THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The requester cannot decide their own draft (maker-checker).'));
  END IF;
  UPDATE public.ai_visual_inspections SET status = p_decision, decided_by = a, decided_at = clock_timestamp(),
    decision_reason = nullif(btrim(coalesce(p_reason, '')), ''), updated_at = clock_timestamp()
  WHERE id = r.id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_visual_decide', 'ai_visual_inspection', r.id::text, NULL,
    jsonb_build_object('decision', p_decision, 'auto_accepted', false), coalesce(btrim(p_reason), ''));
  PERFORM public.notify_emit(ARRAY[r.requested_by], 'ai_visual_decided',
    'AI visual-inspection draft ' || p_decision, coalesce(r.decision_reason, r.summary, ''),
    '/ai?tab=visual', r.task_id, r.region_id, 'ai', 'none', NULL);
  RETURN public.ai_visual_row_json(r);
END $$;

-- Live dashboard/report readings in the caller's region scope; no hand-written numbers.
CREATE OR REPLACE FUNCTION public.ai_visual_stats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_visual_gate(); regs int[] := public.wf_actor_regions('sites', 'view');
BEGIN
  RETURN jsonb_build_object(
    'counts', coalesce((SELECT jsonb_object_agg(status, n) FROM (
      SELECT status, count(*)::int AS n FROM public.ai_visual_inspections
      WHERE regs IS NULL OR region_id = ANY (regs) GROUP BY status) x), '{}'::jsonb),
    'pending', (SELECT count(*)::int FROM public.ai_visual_inspections
      WHERE status IN ('requested', 'draft') AND (regs IS NULL OR region_id = ANY (regs))),
    'avg_confidence', (SELECT round(avg(overall_confidence), 3) FROM public.ai_visual_inspections
      WHERE overall_confidence IS NOT NULL AND (regs IS NULL OR region_id = ANY (regs))),
    'cost_today', coalesce((SELECT sum(cost_estimate) FROM public.ai_visual_inspections
      WHERE created_at >= date_trunc('day', now()) AND (regs IS NULL OR region_id = ANY (regs))), 0),
    'by_site', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', site_id, 'site_code', site_code, 'pending', pending) ORDER BY pending DESC)
      FROM (SELECT i.site_id, s.site_code, count(*)::int AS pending
            FROM public.ai_visual_inspections i LEFT JOIN public.sites s ON s.id = i.site_id
            WHERE i.status IN ('requested', 'draft') AND (regs IS NULL OR i.region_id = ANY (regs))
            GROUP BY i.site_id, s.site_code ORDER BY pending DESC LIMIT 20) y), '[]'::jsonb),
    'auto_accepted', false);
END $$;

-- Job tick (signed job context only): expire stale drafts, escalate pending once, purge old drafts by retention.
-- It never decides a draft and never touches a photo, slot or task.
CREATE OR REPLACE FUNCTION public.ai_visual_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; expired int := 0; escalated int := 0; purged int := 0; r record; recipients uuid[];
BEGIN
  -- door rule: the named signed job only (1662 pattern), checked before ai_visual_cfg()
  -- so a non-job caller gets the job-door refusal, not the cfg reader refusal.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ai_visual_retention' THEN RAISE EXCEPTION 'ai_visual_tick is a job door' USING ERRCODE = 'insufficient_privilege'; END IF;
  v := public.ai_visual_cfg();
  UPDATE public.ai_visual_inspections SET status = 'expired', updated_at = clock_timestamp()
   WHERE status IN ('requested', 'draft') AND expires_at <= now();
  GET DIAGNOSTICS expired = ROW_COUNT;
  FOR r IN SELECT * FROM public.ai_visual_inspections
           WHERE status IN ('requested', 'draft') AND escalated_at IS NULL
             AND created_at <= now() - make_interval(hours => coalesce((v ->> 'escalation_hours')::int, 48)) LOOP
    UPDATE public.ai_visual_inspections SET escalated_at = clock_timestamp() WHERE id = r.id;
    recipients := ARRAY[r.requested_by] || coalesce((SELECT array_agg(x) FROM public.notify_admin_ids() x WHERE x <> r.requested_by), ARRAY[]::uuid[]);
    PERFORM public.notify_emit(recipients, 'ai_visual_escalated', 'AI visual-inspection draft is waiting for human review',
      coalesce(r.summary, ''), '/ai?tab=visual', r.task_id, r.region_id, 'ai', 'none', NULL);
    escalated := escalated + 1;
  END LOOP;
  DELETE FROM public.ai_visual_inspections
   WHERE status IN ('approved', 'rejected', 'expired')
     AND updated_at <= now() - make_interval(days => coalesce((v ->> 'retention_days')::int, 365));
  GET DIAGNOSTICS purged = ROW_COUNT;
  RETURN jsonb_build_object('expired', expired, 'escalated', escalated, 'purged', purged);
END $$;

-- Automation trigger: a new quality photo queues a requested row while the setting is on. The model does not
-- run and nothing is decided here; a person opens the request and runs it. Uploads never fail because of this.
CREATE OR REPLACE FUNCTION public.ai_visual_photo_queued() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; ds public.document_slots%ROWTYPE;
BEGIN
  BEGIN
    v := public.ai_visual_cfg();
    IF coalesce((v ->> 'auto_request_on_photo')::boolean, false)
       AND NOT coalesce((v ->> 'emergency_stop')::boolean, false)
       AND coalesce((public.ai_cfg() -> 'features' ->> 'visual_inspection')::boolean, false)
       AND NEW.mime_type IN ('image/jpeg', 'image/png', 'image/webp')
       AND NEW.slot_id IS NOT NULL AND NEW.uploaded_by IS NOT NULL THEN
      SELECT * INTO ds FROM public.document_slots WHERE id = NEW.slot_id;
      IF FOUND AND ds.region_id IS NOT NULL THEN
        INSERT INTO public.ai_visual_inspections
          (requested_by, region_id, site_id, task_id, slot_id, document_file_id, checklist, expires_at)
        VALUES (NEW.uploaded_by, ds.region_id, ds.site_id, ds.task_id, ds.id, NEW.id,
          '[{"code":"photo_quality","label":"Photo is clear, complete and shows the required work"}]'::jsonb,
          now() + make_interval(days => coalesce((v ->> 'draft_ttl_days')::int, 30)));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- the upload stands; the queue row is best-effort automation, never a gate on evidence
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_visual_photo_queue ON public.document_files;
CREATE TRIGGER ai_visual_photo_queue AFTER INSERT ON public.document_files
  FOR EACH ROW EXECUTE FUNCTION public.ai_visual_photo_queued();

-- Central notification catalogue rows (additive, 2600 pattern): kinds delivered through notify_emit above.
-- The catalogue is NOT wrapped here: lexicographic replay runs 12234 before the later
-- notif_catalogue patchers (9623 and on), which patch its definition in place and would
-- lose their anchor in a wrapper. 9970_ai_visual_late_binding wraps the final catalogue.
CREATE OR REPLACE FUNCTION notif_catalogue_extra_12234() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('code', 'ai_visual_draft', 'category', 'ai', 'label_en', 'AI visual draft ready', 'label_ar', 'مسودة فحص بصري جاهزة', 'kind', 'ai_visual_draft',
      'default_recipients', jsonb_build_array('affected_user'), 'eligible_roles', '"all"'::jsonb, 'system_admins_only', false, 'mandatory', false, 'immediate', false,
      'default_channels', jsonb_build_object('in_app', true, 'email', false, 'sms', false, 'whatsapp', false, 'telegram', false, 'web_push', false, 'webhook', false, 'chat', false)),
    jsonb_build_object('code', 'ai_visual_decided', 'category', 'ai', 'label_en', 'AI visual draft decided', 'label_ar', 'تم حسم مسودة الفحص البصري', 'kind', 'ai_visual_decided',
      'default_recipients', jsonb_build_array('affected_user'), 'eligible_roles', '"all"'::jsonb, 'system_admins_only', false, 'mandatory', false, 'immediate', false,
      'default_channels', jsonb_build_object('in_app', true, 'email', false, 'sms', false, 'whatsapp', false, 'telegram', false, 'web_push', false, 'webhook', false, 'chat', false)),
    jsonb_build_object('code', 'ai_visual_escalated', 'category', 'ai', 'label_en', 'AI visual draft waiting', 'label_ar', 'مسودة فحص بصري بانتظار المراجعة', 'kind', 'ai_visual_escalated',
      'default_recipients', jsonb_build_array('affected_user'), 'eligible_roles', '"all"'::jsonb, 'system_admins_only', false, 'mandatory', false, 'immediate', false,
      'default_channels', jsonb_build_object('in_app', true, 'email', false, 'sms', false, 'whatsapp', false, 'telegram', false, 'web_push', false, 'webhook', false, 'chat', false)))
$$;

DO $$
BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
      ('ai_visual_retention', 'AI visual inspection: expiry, escalation and retention', 'الفحص البصري بالذكاء الاصطناعي: الانتهاء والتصعيد والاحتفاظ', 'daily')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- Data reset coverage (9735 pattern): drafts are working data, wiped on every reset; photos are untouched.
DO $$
DECLARE def text; anchor text := '(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_visual_inspections''' IN def) = 0 AND position(anchor IN def) > 0 THEN
    def := replace(def, anchor, anchor || chr(10) || '    (''ai_visual_inspections'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''notifications'', ''watches'', '; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''ai_visual_inspections''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''notifications'', ''ai_visual_inspections'', ''watches'', ');
      found := true;
    END IF;
  END LOOP;
  -- Anchor absent at this point in a fresh replay: 9970 re-applies this patch and raises there.
  IF NOT found THEN NULL; END IF;
END $$;

-- Ownership and grants (9735 pattern): definer owns, reset role reads/deletes, app role holds no table privilege.
ALTER TABLE public.ai_visual_inspections OWNER TO pmis_definer;
REVOKE ALL ON public.ai_visual_inspections FROM PUBLIC;
GRANT SELECT, DELETE ON public.ai_visual_inspections TO pmis_reset_owner;
DO $$
DECLARE f text; app_roles text;
BEGIN
  FOR f IN SELECT proname || '(' || pg_get_function_identity_arguments(oid) || ')' FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN
    ('ai_visual_cfg','admin_set_ai_visual','ai_visual_gate','ai_visual_row_json','ai_visual_status','ai_visual_cost_today','ai_visual_request','ai_visual_record_draft','ai_visual_list','ai_visual_get','ai_visual_decide','ai_visual_stats','ai_visual_tick','ai_visual_photo_queued','notif_catalogue_extra_12234') LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_visual_cfg(), public.admin_set_ai_visual(jsonb, text, integer), public.ai_visual_status(),
      public.ai_visual_cost_today(), public.ai_visual_request(jsonb), public.ai_visual_record_draft(uuid, jsonb),
      public.ai_visual_list(text, integer), public.ai_visual_get(uuid), public.ai_visual_decide(uuid, text, text),
      public.ai_visual_stats(), public.ai_visual_tick() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ai_cfg(), public.admin_set_ai_config(jsonb, text, integer) TO pmis_app;
  END IF;
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF app_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON public.ai_visual_inspections FROM %s', app_roles);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION ai_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.ai_cfg(); adm boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('ai', 'edit');
  IF NOT adm THEN RETURN jsonb_build_object('enabled', (c ->> 'access') <> 'off', 'access', c -> 'access', 'features', c -> 'features', 'can_edit', false); END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ai.config';
  RETURN c || jsonb_build_object(
    'enabled', (c ->> 'access') <> 'off',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ai.config'),
    'can_edit', public.app_actor_region_filter('ai', 'edit') IS NULL,
    'has_key', jsonb_build_object(
      'local', EXISTS (SELECT 1 FROM public.ai_provider WHERE provider = 'local'),
      'external', EXISTS (SELECT 1 FROM public.ai_provider WHERE provider = 'external')),
    'usage', jsonb_build_object(
      'today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now())),
      'mine_today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = public.app_actor())),
    'semantic', public.ai_semantic_status(),
    'visual', public.ai_visual_status());
END $$;
-- ai_state is defined above, after the ownership/grants block, so its own
-- ownership and grants are applied here (granting it earlier fails on a fresh
-- replay, where no earlier migration has created it yet).
ALTER FUNCTION public.ai_state() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.ai_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_state() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_state() TO pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ai_call_begin(p_feature text, p_provider text, p_model text, p_request_bytes integer, p_prompt text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); keep boolean; v uuid;
BEGIN
  -- grant-gate: signed-in actor, feature switch and ai view right checked below; the row written is the caller's own audit row.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'access') = 'off' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF p_feature IS NULL OR p_feature NOT IN ('draft_text','summarize','nl_search','data_quality','doc_reading','ask','ask_memory','semantic_index','visual_inspection','report_summary','report_anomaly','report_variance','report_nl_query')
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
    GRANT EXECUTE ON FUNCTION public.ai_call_begin(text, text, text, integer, text) TO pmis_app;
  END IF;
END $$;
