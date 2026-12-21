-- ---------------------------------------------------------------------------------------------------------------------
-- 9735_ai_semantic_index: the embeddings index behind the ask (ITEM-ASK-SEMANTIC-INDEX, design docs/plans/2026-12-10-design-ask-semantic-index.md).
-- Mirror: db/sql/9735_ai_semantic_index.sql (kept identical to prisma/migrations/9735_ai_semantic_index/migration.sql). Stacked on 9734.
-- The one rule: THE INDEX NEVER ANSWERS, IT ONLY RANKS. A hit is re-read through the AI record reader as the calling
-- user before it reaches a prompt; row security, masking and visibility are enforced at re-read, never trusted from the index.
--   * ai_semantic_chunks + ai_semantic_state: door tables, RLS ENABLE+FORCE, one definer-only policy each (TO pmis_definer),
--     the app role holds nothing (dual REVOKE sham_app, pmis_app guarded per role existence), pmis_reset_owner SELECT+DELETE,
--     data_reset_plan() and data_reset_core() patched in place, data-reset.md gains the rows.
--   * ai.config.features.semantic_index (default false; requires ask or nl_search, refuse-not-cascade) and the provider
--     entries gain embeddings_model (default '' = embeddings not configured). ai_calls_feature_check widened.
--   * ai.semantic: the guarded setting (9587 pattern) with the per-source doors {documents, messages, mail, calendar,
--     dashboards} - each OFF on its own - plus embedding_dim, chunk_chars, chunk_overlap, max_candidates. Changed only
--     through admin_set_ai_semantic (reason, If-Match, audit row ai_semantic_update).
--   * Doors: ai_semantic_search (ranking only), ai_semantic_upsert / ai_semantic_forget / ai_semantic_indexed_ids (job
--     context only), ai_semantic_status (admin). SECURITY DEFINER writers carry in-body caller checks.
--   * job_registry: one hourly ingest tick per source kind (inert while its source switch is off) and the daily tombstone
--     sweep. At this head only the documents module exists; messages/mail/calendar/dashboards ticks are no-ops until
--     their modules land (the Connect M-chain), the doors are generic and ready.
--   * Deploy prerequisite: the pgvector extension on the database (PostgreSQL 16), like btree_gist/pgcrypto before it.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

-- pgvector guard (isolated-test repair 9): fail before touching anything when the
-- extension is not available on this server, with the exact remedy, instead of a
-- bare CREATE EXTENSION error mid-install. The installer preflights the same check;
-- app_grants.sql already guards its ai_semantic_* REVOKE with to_regclass, so the
-- grants never fall with this migration. Skipping silently is not an option: the
-- migration would be recorded as applied and the index tables would never be created.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    RAISE EXCEPTION 'migration 9735_ai_semantic_index requires the pgvector extension, which is not available on this PostgreSQL server. Install it first (Debian/Ubuntu: postgresql-16-pgvector; Docker: pgvector/pgvector:pg16), then re-run the installer/update. Nothing from this migration was applied.';
  END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE public.ai_semantic_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind text NOT NULL CHECK (source_kind IN ('document', 'message', 'mail', 'calendar', 'dashboard')),
  source_id text NOT NULL,
  chunk_seq integer NOT NULL CHECK (chunk_seq >= 0),
  content text NOT NULL CHECK (char_length(content) <= 4000),
  embedding vector NOT NULL,
  region_id uuid NULL,
  source_updated_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_kind, source_id, chunk_seq)
);
CREATE INDEX ai_semantic_chunks_source ON public.ai_semantic_chunks (source_kind, source_id);
-- The embedding column carries no typmod: the doors enforce vector_dims(embedding) = the configured dim
-- (384..3072) on write, so one column serves every ai.semantic.embedding_dim without a rebuild. No hnsw
-- index: pgvector caps hnsw at 2000 dimensions for vector, above the configurable maximum, so ranking is an
-- exact cosine scan over the enabled kinds (the index only ranks; every hit is re-read as the caller).

CREATE TABLE public.ai_semantic_state (
  source_kind text PRIMARY KEY CHECK (source_kind IN ('document', 'message', 'mail', 'calendar', 'dashboard')),
  last_seen_at timestamptz NOT NULL DEFAULT '1970-01-01 00:00:00+00',
  last_run_at timestamptz NULL,
  last_status text NOT NULL DEFAULT 'never' CHECK (last_status IN ('never', 'ok', 'not_configured', 'error')),
  indexed_count integer NOT NULL DEFAULT 0
);
INSERT INTO public.ai_semantic_state (source_kind) VALUES ('document'), ('message'), ('mail'), ('calendar'), ('dashboard');

ALTER TABLE public.ai_semantic_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_semantic_chunks FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_semantic_chunks_definer ON public.ai_semantic_chunks TO pmis_definer USING (true) WITH CHECK (true);
ALTER TABLE public.ai_semantic_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_semantic_state FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_semantic_state_definer ON public.ai_semantic_state TO pmis_definer USING (true) WITH CHECK (true);

-- The audit rows may name the new feature.
ALTER TABLE ai_calls DROP CONSTRAINT ai_calls_feature_check;
ALTER TABLE ai_calls ADD CONSTRAINT ai_calls_feature_check CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'ask', 'ask_memory', 'semantic_index', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'));

-- The feature switch joins the AI configuration (9734 pattern): rebuilt from the live text of 9734 with only the
-- semantic_index lines and the per-provider embeddings_model added.
CREATE OR REPLACE FUNCTION public.ai_cfg() RETURNS jsonb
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

CREATE OR REPLACE FUNCTION public.admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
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

-- ai.semantic: the per-source doors and the chunking knobs (9587 guarded-setting pattern).
INSERT INTO settings (key, value, description, updated_at)
VALUES ('ai.semantic', '{"sources": {"documents": false, "messages": false, "mail": false, "calendar": false, "dashboards": false}, "embedding_dim": 1536, "chunk_chars": 1200, "chunk_overlap": 120, "max_candidates": 20, "min_score": 0, "emergency_stop": false}'::jsonb,
        'AI semantic index (9735): the per-source ingestion doors (each off on its own) and the chunking knobs. Changed only through admin_set_ai_semantic.', now())
ON CONFLICT (key) DO NOTHING;

-- The ai.semantic key declared in the central registry (9639, 9669 pattern), so the completeness check stays empty.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.semantic', 'ai', 'object', '{"sources": {"documents": false, "messages": false, "mail": false, "calendar": false, "dashboards": false}, "embedding_dim": 1536, "chunk_chars": 1200, "chunk_overlap": 120, "max_candidates": 20, "min_score": 0, "emergency_stop": false}'::jsonb, 'admin_set_ai_semantic', '/settings/ai', 'AI semantic index (migration 9735): the per-source ingestion doors (each off on its own) and the chunking knobs.',
   'settings registry ai semantic (9735): key seeded by 9735, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["sources","embedding_dim","chunk_chars","chunk_overlap","max_candidates","min_score","emergency_stop"]}'::jsonb, '{"control":"json","section":"ai","label_en":"AI semantic index","label_ar":"الفهرس الدلالي للذكاء الاصطناعي","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"/settings/ai/semantic","en":"AI semantic settings","ar":"إعدادات الفهرس الدلالي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_ai_semantic ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_semantic_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_semantic_delete ON settings;
CREATE TRIGGER b_settings_ai_semantic BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ai.semantic') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_semantic_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.semantic' OR NEW.key = 'ai.semantic') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_semantic_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.semantic') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.ai_semantic_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"sources": {"documents": false, "messages": false, "mail": false, "calendar": false, "dashboards": false}, "embedding_dim": 1536, "chunk_chars": 1200, "chunk_overlap": 120, "max_candidates": 20, "min_score": 0, "emergency_stop": false}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT value INTO v FROM public.settings WHERE key = 'ai.semantic';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_ai_semantic(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; kinds text[] := ARRAY['documents','messages','mail','calendar','dashboards'];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN ('sources','embedding_dim','chunk_chars','chunk_overlap','max_candidates','min_score','emergency_stop'))
     OR jsonb_typeof(p_body -> 'sources') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'sources') x WHERE x <> ALL (kinds))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'sources') e WHERE jsonb_typeof(e.value) <> 'boolean')
     OR jsonb_typeof(p_body -> 'embedding_dim') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'embedding_dim') = 'number' THEN (p_body ->> 'embedding_dim')::int END) NOT BETWEEN 384 AND 3072
     OR jsonb_typeof(p_body -> 'chunk_chars') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'chunk_chars') = 'number' THEN (p_body ->> 'chunk_chars')::int END) NOT BETWEEN 500 AND 4000
     OR jsonb_typeof(p_body -> 'chunk_overlap') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'chunk_overlap') = 'number' THEN (p_body ->> 'chunk_overlap')::int END) NOT BETWEEN 0 AND 400
     OR (CASE WHEN jsonb_typeof(p_body -> 'chunk_overlap') = 'number' THEN (p_body ->> 'chunk_overlap')::int END) >= (CASE WHEN jsonb_typeof(p_body -> 'chunk_chars') = 'number' THEN (p_body ->> 'chunk_chars')::int END)
     OR jsonb_typeof(p_body -> 'max_candidates') <> 'number' OR (CASE WHEN jsonb_typeof(p_body -> 'max_candidates') = 'number' THEN (p_body ->> 'max_candidates')::int END) NOT BETWEEN 1 AND 100
     OR coalesce(CASE WHEN jsonb_typeof(p_body -> 'min_score') = 'number' THEN (p_body ->> 'min_score')::numeric END, 0) NOT BETWEEN 0 AND 1
     OR coalesce(jsonb_typeof(p_body -> 'emergency_stop'), 'boolean') <> 'boolean' THEN
    PERFORM public.wfe_err1('/semantic', 'invalid', 'The semantic settings are {sources {documents, messages, mail, calendar, dashboards} each a boolean, embedding_dim 384..3072, chunk_chars 500..4000, chunk_overlap 0..400 below chunk_chars, max_candidates 1..100, min_score 0..1, emergency_stop boolean}.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'ai.semantic' FOR UPDATE;
  cur := public.ai_semantic_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.semantic') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the semantic configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.semantic';
  res := public.ai_semantic_status();
  -- A dim change invalidates every stored vector: say so in the door answer; the ingestion ticks rebuild from their watermarks after a forget.
  res := res || jsonb_build_object('reindex_required', (cur ->> 'embedding_dim') <> (p_body ->> 'embedding_dim'));
  PERFORM public.log_audit_write('ai_semantic_update', 'setting', 'ai.semantic', cur, public.ai_semantic_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- The Settings > AI page state (1661 text, rebuilt in place): the admin part gains the semantic block; the public part
-- is unchanged (its features map already carries the semantic_index boolean from ai_cfg()).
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
    'semantic', public.ai_semantic_status());
END $$;

-- The read door: RANKING ONLY. Gate: a signed-in actor or a signed job, and the semantic_index feature on. It does no
-- visibility filtering by itself; every hit is re-read through the AI reader as the caller before use.
CREATE OR REPLACE FUNCTION public.ai_semantic_search(p_query_vec vector, p_kinds text[], p_limit integer)
RETURNS TABLE (source_kind text, source_id text, score double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; k int; dim int;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  IF NOT coalesce((public.ai_cfg() -> 'features' ->> 'semantic_index')::boolean, false) THEN RAISE EXCEPTION 'semantic_index is switched off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce((public.ai_semantic_cfg() ->> 'emergency_stop')::boolean, false) THEN RAISE EXCEPTION 'semantic index is stopped by the emergency stop' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.ai_semantic_cfg();
  dim := (cfg ->> 'embedding_dim')::int;
  IF vector_dims(p_query_vec) <> dim THEN RAISE EXCEPTION 'query vector dim % does not match the configured dim %', vector_dims(p_query_vec), dim USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_kinds IS NULL OR EXISTS (SELECT 1 FROM unnest(p_kinds) x WHERE x NOT IN ('document','message','mail','calendar','dashboard')) THEN
    PERFORM public.wfe_err1('/kinds', 'invalid', 'kinds is a list of document, message, mail, calendar, dashboard.');
  END IF;
  k := least(greatest(coalesce(p_limit, 20), 1), (cfg ->> 'max_candidates')::int);
  RETURN QUERY
  SELECT c.source_kind, c.source_id, (1 - (c.embedding <=> p_query_vec))::double precision AS score
    FROM public.ai_semantic_chunks c
   WHERE c.source_kind = ANY (p_kinds) AND vector_dims(c.embedding) = dim
   ORDER BY c.embedding <=> p_query_vec
   LIMIT k;
END $$;

-- The ingest writer: job context only, never an actor. Each payload row re-chunks its (source_kind, source_id) pair
-- wholesale: the pair's old chunks go first, then the new set lands. Masked fields are already omitted and redact[]
-- already applied by the caller (the ingestion tick) before anything reaches this door.
CREATE OR REPLACE FUNCTION public.ai_semantic_upsert(p_rows jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; n int := 0; dim int; cfg jsonb; src text;
BEGIN
  src := public.app_ctx_get('job_name');
  IF src IS NULL OR src NOT LIKE 'ai_semantic_ingest_%' THEN RAISE EXCEPTION 'not an ingestion job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed ingestion job only
  -- grant-gate: the caller check above (the named ingestion job); the rows written are derived index data for that job's source kind.
  cfg := public.ai_semantic_cfg();
  dim := (cfg ->> 'embedding_dim')::int;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 500 THEN
    PERFORM public.wfe_err1('/rows', 'invalid', 'rows is an array of at most 500 chunks.');
  END IF;
  FOR r IN SELECT DISTINCT jsonb_build_object('k', e ->> 'source_kind', 'i', e ->> 'source_id') FROM jsonb_array_elements(p_rows) e LOOP
    DELETE FROM public.ai_semantic_chunks WHERE source_kind = r ->> 'k' AND source_id = r ->> 'i';
  END LOOP;
  INSERT INTO public.ai_semantic_chunks (source_kind, source_id, chunk_seq, content, embedding, region_id, source_updated_at)
  SELECT e ->> 'source_kind', e ->> 'source_id', (e ->> 'chunk_seq')::int, e ->> 'content',
         (e ->> 'embedding')::vector, NULLIF(e ->> 'region_id', '')::uuid, (e ->> 'source_updated_at')::timestamptz
    FROM jsonb_array_elements(p_rows) e
   WHERE e ->> 'source_kind' IN ('document','message','mail','calendar','dashboard')
     AND char_length(e ->> 'content') BETWEEN 1 AND 4000
     AND vector_dims((e ->> 'embedding')::vector) = dim;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.ai_semantic_forget(p_kind text, p_id text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int; src text;
BEGIN
  src := public.app_ctx_get('job_name');
  IF src IS NULL OR (src NOT LIKE 'ai_semantic_ingest_%' AND src <> 'ai_semantic_tombstones') THEN RAISE EXCEPTION 'not an ingestion or tombstone job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed job only
  -- grant-gate: the caller check above; deletion is by exact (kind, id) the job computed from its own module diff.
  IF p_kind IS NULL OR p_kind NOT IN ('document','message','mail','calendar','dashboard') OR p_id IS NULL OR btrim(p_id) = '' THEN
    PERFORM public.wfe_err1('/source', 'invalid', 'A source kind and id.');
  END IF;
  DELETE FROM public.ai_semantic_chunks WHERE source_kind = p_kind AND source_id = p_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- The indexed ids of one kind, for the tombstone diff: job context only.
CREATE OR REPLACE FUNCTION public.ai_semantic_indexed_ids(p_kind text) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'not a signed job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed job only
  IF p_kind IS NULL OR p_kind NOT IN ('document','message','mail','calendar','dashboard') THEN
    PERFORM public.wfe_err1('/kind', 'invalid', 'A source kind.');
  END IF;
  RETURN QUERY SELECT DISTINCT c.source_id FROM public.ai_semantic_chunks c WHERE c.source_kind = p_kind;
END $$;

-- The per-source state for the Settings page and the ingestion ticks' bookkeeping.
CREATE OR REPLACE FUNCTION public.ai_semantic_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  cfg := public.ai_semantic_cfg();
  RETURN jsonb_build_object('settings', cfg, 'version', public.settings_etag('ai.semantic'),
    'sources', coalesce((SELECT jsonb_object_agg(s.source_kind, jsonb_build_object(
        'indexed_count', s.indexed_count, 'last_seen_at', s.last_seen_at, 'last_run_at', s.last_run_at, 'last_status', s.last_status))
      FROM public.ai_semantic_state s), '{}'::jsonb));
END $$;

-- The tick bookkeeping writer: the named ingestion job stamps its run and watermark. Job context only.
CREATE OR REPLACE FUNCTION public.ai_semantic_mark(p_kind text, p_status text, p_count integer, p_seen_at timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src text;
BEGIN
  src := public.app_ctx_get('job_name');
  IF src IS NULL OR (src NOT LIKE 'ai_semantic_ingest_%' AND src <> 'ai_semantic_tombstones') THEN RAISE EXCEPTION 'not an ingestion or tombstone job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed job only
  -- grant-gate: the caller check above; the write is the job's own bookkeeping row.
  UPDATE public.ai_semantic_state
     SET last_run_at = now(), last_status = p_status, indexed_count = coalesce(p_count, indexed_count),
         last_seen_at = greatest(last_seen_at, coalesce(p_seen_at, last_seen_at))
   WHERE source_kind = p_kind;
END $$;

-- Data reset coverage (0152): the index is derived data, rebuilt by ingestion; wiped on every reset.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text; anchor text := '(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_semantic_chunks''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the notifications delete anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''ai_semantic_chunks'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''), (''ai_semantic_state'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
    EXECUTE def;
  END IF;
END $$;

-- data_reset_core also refuses a delete table with no place in its delete order (ord). The index tables have
-- no cascade parent, so they take an explicit place right before baseline_entries (chunks before state; the
-- state rows are re-seeded by the tick on its next run), keeping the baseline_entries/baseline_versions marker
-- that 9734/1181 anchor on intact (11722 pattern). Patched in place, idempotent, first match only.
DO $$
DECLARE def text; anchor text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''ai_semantic_chunks''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries delete-order anchor was not found'; END IF;
    def := regexp_replace(def, anchor, '''ai_semantic_chunks'', ''ai_semantic_state'', ''baseline_entries'', ''baseline_versions'',');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO public.ai_semantic_state (source_kind)
  SELECT k FROM (VALUES ('document'), ('message'), ('mail'), ('calendar'), ('dashboard')) v(k)
  WHERE NOT EXISTS (SELECT 1 FROM public.ai_semantic_state s WHERE s.source_kind = v.k);

-- The ticks (registry rows so Settings shows them like every tick; the source switch is the real gate).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('ai_semantic_ingest_documents', 'AI semantic index: documents', 'الفهرس الدلالي للذكاء الاصطناعي: المستندات', 'hourly'),
  ('ai_semantic_ingest_messages', 'AI semantic index: messages', 'الفهرس الدلالي للذكاء الاصطناعي: الرسائل', 'hourly'),
  ('ai_semantic_ingest_mail', 'AI semantic index: mail', 'الفهرس الدلالي للذكاء الاصطناعي: البريد', 'hourly'),
  ('ai_semantic_ingest_calendar', 'AI semantic index: calendar', 'الفهرس الدلالي للذكاء الاصطناعي: التقويم', 'hourly'),
  ('ai_semantic_ingest_dashboards', 'AI semantic index: dashboards', 'الفهرس الدلالي للذكاء الاصطناعي: لوحات المعلومات', 'hourly'),
  ('ai_semantic_tombstones', 'AI semantic index: tombstone sweep', 'الفهرس الدلالي للذكاء الاصطناعي: كنس المحذوفات', 'daily')
ON CONFLICT (code) DO NOTHING;

-- Ownership and grants (9157 pattern): the definer owns and holds everything; the reset role reads and deletes; the app
-- role holds nothing (dual REVOKE, the #586 security ruling; the sham_* roles are created by a later migration on
-- existing databases, so guard separately).
ALTER TABLE public.ai_semantic_chunks OWNER TO pmis_definer;
ALTER TABLE public.ai_semantic_state OWNER TO pmis_definer;
REVOKE ALL ON public.ai_semantic_chunks FROM PUBLIC;
REVOKE ALL ON public.ai_semantic_state FROM PUBLIC;
GRANT SELECT, DELETE ON public.ai_semantic_chunks, public.ai_semantic_state TO pmis_reset_owner;
DO $$
DECLARE f text; app_roles text;
BEGIN
  FOR f IN SELECT proname || '(' || pg_get_function_identity_arguments(oid) || ')' FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN
    ('ai_semantic_cfg','admin_set_ai_semantic','ai_semantic_search','ai_semantic_upsert','ai_semantic_forget','ai_semantic_indexed_ids','ai_semantic_status','ai_semantic_mark') LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_semantic_cfg(), public.admin_set_ai_semantic(jsonb, text, integer), public.ai_semantic_search(vector, text[], integer), public.ai_semantic_status(), public.ai_semantic_upsert(jsonb), public.ai_semantic_forget(text, text), public.ai_semantic_indexed_ids(text), public.ai_semantic_mark(text, text, integer, timestamptz) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ai_state(), public.ai_cfg(), public.admin_set_ai_config(jsonb, text, integer) TO pmis_app;
  END IF;
  -- One dual REVOKE naming both app roles that exist (sham_app, pmis_app).
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF app_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON public.ai_semantic_chunks, public.ai_semantic_state FROM %s', app_roles);
  END IF;
END $$;

COMMENT ON TABLE public.ai_semantic_chunks IS '9735: the embeddings chunks of the ask semantic index (derived data; masked fields omitted and redact[] applied at ingest; ranking only - every hit is re-read through the AI reader as the caller).';
COMMENT ON TABLE public.ai_semantic_state IS '9735: one row per source kind: the ingestion watermark, last run, status and count.';

-- The embeddings call is an ai_calls row of feature semantic_index: widen ai_call_begin (9588 text) to accept it, and
-- let a region-scoped ai view right call (9592 rule; row security still decides the data read).
CREATE OR REPLACE FUNCTION public.ai_call_begin(p_feature text, p_provider text, p_model text, p_request_bytes integer, p_prompt text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); keep boolean; v uuid;
BEGIN
  -- grant-gate: signed-in actor, feature switch and ai view right checked below; the row written is the caller's own audit row.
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
