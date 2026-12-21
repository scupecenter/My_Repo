-- 1662: AI audit retention sweep (stacked on 1661). The per-use audit ai_calls is kept for a bounded time, then the
-- scheduler's daily sweep deletes the old rows. Additive: no new table, no permission change.
-- Mirror of this file: apps/api/prisma/migrations/1662_ai_retention/migration.sql (kept byte-identical).
--
-- WHAT.
--   * ai.config gains retention_days (7..3650; default 365 while it is not configured): how long an AI audit row is kept.
--     Same guarded door (admin_set_ai_config), no new setting key. Patched in place: ai_cfg() and admin_set_ai_config()
--     are replaced with the extra field.
--   * ai_retention_tick(): the sweep the one scheduler loop calls once a day (jobs.service.ts, registry code ai_retention,
--     switched off in Settings like every tick, never deleted). Deletes ai_calls older than retention_days, returns the
--     count. Runs as the definer with no actor (like notif_policy_tick); the rows are audit rows, not record data.
--   * job_registry gains the ai_retention row (daily, on by default).
-- Retention note: the default 365 days is an owner question (recommendation: 365); changing it later is one Settings save.

SELECT set_config('app.region_ids', '*', true);

-- The setting as stored, now with retention_days; a damaged value reads as off, a missing retention_days reads as 365.
CREATE OR REPLACE FUNCTION ai_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": [], "retention_days": 365}'::jsonb;
BEGIN
  -- reader gate (tighten-only): a signed-in user (actor) or any signed job context; no anonymous caller reads the AI configuration.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'ai config requires a session or a job' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'ai.config';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; known text[] := ARRAY['access','provider','providers','external_allowed','fallback','features','per_user_daily','global_daily','keep_text','redact','retention_days'];
        feats text[] := ARRAY['draft_text','summarize','nl_search','data_quality','doc_reading']; prov text; p jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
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
     OR jsonb_typeof(p_body -> 'retention_days') <> 'number' OR (p_body ->> 'retention_days')::int NOT BETWEEN 7 AND 3650 THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {access off|read|read_write, provider local|external, providers {local, external} each {endpoint_url (http(s) URL or empty), models (at most 20 names), default_model (empty or one of models), timeout_ms 3000..120000}, external_allowed, fallback, features {draft_text, summarize, nl_search, data_quality, doc_reading}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts), retention_days 7..3650}.');
  END IF;
  FOREACH prov IN ARRAY ARRAY['local', 'external'] LOOP
    p := p_body -> 'providers' -> prov;
    IF jsonb_typeof(p) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN ('endpoint_url', 'models', 'default_model', 'timeout_ms'))
       OR jsonb_typeof(p -> 'endpoint_url') <> 'string' OR char_length(p ->> 'endpoint_url') > 200
       OR ((p ->> 'endpoint_url') <> '' AND (p ->> 'endpoint_url') !~ '^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$')
       OR (prov = 'external' AND (p ->> 'endpoint_url') <> '' AND (p ->> 'endpoint_url') NOT LIKE 'https://%')
       OR jsonb_typeof(p -> 'models') <> 'array' OR jsonb_array_length(p -> 'models') > 20
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'models') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 120)
       OR jsonb_typeof(p -> 'default_model') <> 'string'
       OR ((p ->> 'default_model') <> '' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'models') mm WHERE mm = p ->> 'default_model'))
       OR jsonb_typeof(p -> 'timeout_ms') <> 'number' OR (p ->> 'timeout_ms')::int NOT BETWEEN 3000 AND 120000 OR (p ->> 'timeout_ms')::int <> (p ->> 'timeout_ms')::numeric THEN
      PERFORM public.wfe_err1(concat('/providers/', prov), 'invalid', 'A provider is {endpoint_url (http(s) URL or empty; external needs https), models (at most 20 names of 1..120 chars), default_model (empty or one of models), timeout_ms 3000..120000}.');
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  cur := public.ai_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  res := public.ai_state();
  PERFORM public.log_audit_write('ai_config_update', 'setting', 'ai.config', cur, public.ai_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- The sweep: delete the audit rows older than retention_days; returns the count. No actor (the scheduler calls it as the definer).
CREATE OR REPLACE FUNCTION ai_retention_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int; n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ai_retention' THEN RAISE EXCEPTION 'not the ai_retention job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job
  days := coalesce((public.ai_cfg() ->> 'retention_days')::int, 365);
  days := greatest(7, least(3650, days));
  DELETE FROM public.ai_calls WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

COMMENT ON FUNCTION ai_retention_tick() IS '1662: the daily retention sweep of the AI per-use audit (ai_calls older than ai.config retention_days, 7..3650, default 365). Called by the one scheduler loop (registry code ai_retention).';

COMMENT ON TABLE ai_calls IS 'AI foundation (1661): the per-use audit of AI calls. Prompt and response text only while the setting keep_text is on. Nothing is ever updated after finish; rows older than retention_days are deleted by the daily retention sweep (1662).';

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('ai_retention', 'AI audit retention sweep', 'مسح سجل تدقيق الذكاء الاصطناعي القديم', 'daily')
ON CONFLICT (code) DO NOTHING;

ALTER FUNCTION ai_retention_tick() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION ai_retention_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ai_retention_tick() TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ai_retention_tick() TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_cfg() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_ai_config(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_retention_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'field', 'retention_days', 'job', 'ai_retention'),
        'AI audit retention sweep (migration 1662). Default 365 days.');
