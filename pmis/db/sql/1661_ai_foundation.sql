-- 1661: AI integration foundation. Off by default, admin-only, removable as one piece.
-- Mirror of this file: apps/api/prisma/migrations/1661_ai_foundation/migration.sql (kept byte-identical).
--
-- WHAT.
--   * Guarded setting `ai.config`: {enabled, mode local|external, endpoint_url, model, features{...}, per_user_daily, global_daily, keep_text, redact[]}.
--     Master switch `enabled` is the kill switch. Changed only through admin_set_ai_config (admin of `ai`, all regions, reason, If-Match, audit).
--   * Table ai_provider (one row): the provider key, encrypted API-side (AES-256-GCM, the same envelope as outbound destinations); the database only
--     ever holds ciphertext. Never returned; ai_key_enc() hands the ciphertext to the API for a call, like outbound_claim().
--   * Table ai_calls: the per-use audit (who, feature, model, byte counts, status, error). Prompt and response text are stored only when the admin
--     switches keep_text on. Door tables: the app role has no direct grant; reads and writes go through the functions below.
--   * Using a feature needs the `ai` view right (module `ai`, default: no role has it); changing the configuration needs the `ai` edit right for all
--     regions (System Admin by default). No existing role, grant or default changes.
-- Configuration table rules: RLS on, KEEP in data_reset_plan(), pmis_reset_owner grant.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ai.config', '{"enabled": false, "mode": "local", "endpoint_url": "", "model": "", "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": []}'::jsonb,
        'AI foundation (1661): the AI connection and its switches. Changed only through admin_set_ai_config.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_ai_config ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_config_update ON settings;
DROP TRIGGER IF EXISTS b_settings_ai_config_delete ON settings;
CREATE TRIGGER b_settings_ai_config BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ai.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_config_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.config' OR NEW.key = 'ai.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_ai_config_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ai.config') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE IF NOT EXISTS ai_provider (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  key_enc     text NOT NULL CHECK (key_enc LIKE 'v1:%' AND char_length(key_enc) <= 4000),
  updated_by  uuid,
  updated_at  timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_provider IS 'AI foundation (1661): the provider key as AES-256-GCM ciphertext (API-side encryption, AAD ai_provider). One row; the plaintext never reaches the database.';

CREATE TABLE IF NOT EXISTS ai_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL,
  feature        text NOT NULL CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading')),
  model          text NOT NULL DEFAULT '',
  request_bytes  integer NOT NULL DEFAULT 0 CHECK (request_bytes >= 0),
  response_bytes integer NOT NULL DEFAULT 0 CHECK (response_bytes >= 0),
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error', 'refused')),
  error_code     text CHECK (error_code IS NULL OR char_length(error_code) <= 60),
  prompt_text    text CHECK (prompt_text IS NULL OR char_length(prompt_text) <= 100000),
  response_text  text CHECK (response_text IS NULL OR char_length(response_text) <= 100000),
  created_at     timestamptz(6) NOT NULL DEFAULT now(),
  finished_at    timestamptz(6)
);
COMMENT ON TABLE ai_calls IS 'AI foundation (1661): the per-use audit of AI calls. Prompt and response text only while the setting keep_text is on. Nothing is ever updated after finish or deleted by the app.';
CREATE INDEX IF NOT EXISTS ai_calls_user_day_idx ON ai_calls (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_calls_day_idx ON ai_calls (created_at DESC);

ALTER TABLE ai_provider ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_calls ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_provider' AND policyname = 'ai_provider_door') THEN
    CREATE POLICY ai_provider_door ON ai_provider FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_calls' AND policyname = 'ai_calls_door') THEN
    CREATE POLICY ai_calls_door ON ai_calls FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- The setting as stored; a damaged value reads as off.
CREATE OR REPLACE FUNCTION ai_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "mode": "local", "endpoint_url": "", "model": "", "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": []}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ai.config';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

-- The Settings > AI page. Every signed-in user gets the public part (is it on, which features); the full configuration,
-- the key state and the usage numbers only for an admin of `ai`.
CREATE OR REPLACE FUNCTION ai_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.ai_cfg(); adm boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('ai', 'edit');
  IF NOT adm THEN RETURN jsonb_build_object('enabled', c -> 'enabled', 'features', c -> 'features', 'can_edit', false); END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ai.config';
  RETURN c || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ai.config'),
    'can_edit', public.app_actor_region_filter('ai', 'edit') IS NULL,
    'has_key', EXISTS (SELECT 1 FROM public.ai_provider),
    'usage', jsonb_build_object(
      'today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now())),
      'mine_today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = public.app_actor())));
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; known text[] := ARRAY['enabled','mode','endpoint_url','model','features','per_user_daily','global_daily','keep_text','redact'];
        feats text[] := ARRAY['draft_text','summarize','nl_search','data_quality','doc_reading']; r text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x <> ALL (known))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_body -> 'mode') <> 'string' OR (p_body ->> 'mode') NOT IN ('local', 'external')
     OR jsonb_typeof(p_body -> 'endpoint_url') <> 'string' OR char_length(p_body ->> 'endpoint_url') > 200
     OR ((p_body ->> 'endpoint_url') <> '' AND (p_body ->> 'endpoint_url') !~ '^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$')
     OR jsonb_typeof(p_body -> 'model') <> 'string' OR char_length(p_body ->> 'model') > 120
     OR jsonb_typeof(p_body -> 'features') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'features') x WHERE x <> ALL (feats))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'features') e WHERE jsonb_typeof(e.value) <> 'boolean')
     OR jsonb_typeof(p_body -> 'per_user_daily') <> 'number' OR (p_body ->> 'per_user_daily')::int NOT BETWEEN 1 AND 1000
     OR jsonb_typeof(p_body -> 'global_daily') <> 'number' OR (p_body ->> 'global_daily')::int NOT BETWEEN 1 AND 100000
     OR jsonb_typeof(p_body -> 'keep_text') <> 'boolean'
     OR jsonb_typeof(p_body -> 'redact') <> 'array' OR jsonb_array_length(p_body -> 'redact') > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'redact') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 100) THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {enabled, mode local|external, endpoint_url (http(s) URL or empty), model, features {draft_text, summarize, nl_search, data_quality, doc_reading}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts)}.');
  END IF;
  IF (p_body ->> 'mode') = 'external' AND (p_body ->> 'endpoint_url') NOT LIKE 'https://%' THEN
    PERFORM public.wfe_err1('/endpoint_url', 'invalid', 'An external provider needs an https URL.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  cur := public.ai_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = p_body THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI configuration.')); END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  res := public.ai_state();
  PERFORM public.log_audit_write('ai_config_update', 'setting', 'ai.config', cur, public.ai_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- The provider key, stored as ciphertext (the API encrypts; the database never sees the plaintext). Reason and audit, no value in the audit.
CREATE OR REPLACE FUNCTION admin_set_ai_key(p_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enc IS NULL OR p_enc NOT LIKE 'v1:%' OR char_length(p_enc) > 4000 THEN
    PERFORM public.wfe_err1('/key', 'invalid', 'The key is missing or too long.');
  END IF;
  INSERT INTO public.ai_provider (id, key_enc, updated_by, updated_at) VALUES (1, p_enc, public.app_actor(), clock_timestamp())
  ON CONFLICT (id) DO UPDATE SET key_enc = EXCLUDED.key_enc, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('ai_key_update', 'setting', 'ai.config', NULL, jsonb_build_object('has_key', true), btrim(p_reason));
  RETURN public.ai_state();
END $$;

-- The ciphertext of the provider key for one call (the API decrypts with the configured key, like outbound_claim()).
CREATE OR REPLACE FUNCTION ai_key_enc() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT key_enc INTO e FROM public.ai_provider WHERE id = 1;
  RETURN e;
END $$;

-- One AI call starts: the master switch, the feature switch, the caller's `ai` view right and the daily caps are checked,
-- then the audit row is written (status running). A refusal raises; nothing is written then.
CREATE OR REPLACE FUNCTION ai_call_begin(p_feature text, p_model text, p_request_bytes integer, p_prompt text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); keep boolean; v uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF p_feature IS NULL OR p_feature NOT IN ('draft_text','summarize','nl_search','data_quality','doc_reading')
     OR NOT coalesce((c -> 'features' ->> p_feature)::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This AI feature is switched off.'));
  END IF;
  IF NOT public.app_can('ai', 'view') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to use AI features.')); END IF;
  IF (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = a) >= (c ->> 'per_user_daily')::int
     OR (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now())) >= (c ->> 'global_daily')::int THEN
    PERFORM public.wf_err('rate_limited', jsonb_build_object('detail', 'The daily AI limit is reached.'));
  END IF;
  keep := coalesce((c ->> 'keep_text')::boolean, false);
  INSERT INTO public.ai_calls (user_id, feature, model, request_bytes, prompt_text)
  VALUES (a, p_feature, coalesce(left(p_model, 120), ''), greatest(coalesce(p_request_bytes, 0), 0), CASE WHEN keep THEN left(p_prompt, 100000) END)
  RETURNING id INTO v;
  RETURN v;
END $$;

-- The call ends: status and byte counts of the caller's own running row.
CREATE OR REPLACE FUNCTION ai_call_finish(p_id uuid, p_status text, p_response_bytes integer, p_error text, p_response text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); keep boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('ok', 'error', 'refused') THEN PERFORM public.wfe_err1('/status', 'invalid', 'Status is ok, error or refused.'); END IF;
  keep := coalesce((public.ai_cfg() ->> 'keep_text')::boolean, false);
  UPDATE public.ai_calls
     SET status = p_status, response_bytes = greatest(coalesce(p_response_bytes, 0), 0), error_code = left(p_error, 60),
         response_text = CASE WHEN keep THEN left(p_response, 100000) END, finished_at = clock_timestamp()
   WHERE id = p_id AND user_id = a AND status = 'running';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

-- The audit page of one day (admin of `ai`), newest first, at most 200; the text columns only for the admin.
CREATE OR REPLACE FUNCTION ai_calls_of_day(p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := coalesce(p_day, now()::date);
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  RETURN coalesce((SELECT jsonb_agg(j ORDER BY ts DESC) FROM (
    SELECT c.created_at AS ts, jsonb_build_object('id', c.id, 'feature', c.feature, 'model', c.model, 'status', c.status, 'error_code', c.error_code,
             'request_bytes', c.request_bytes, 'response_bytes', c.response_bytes, 'created_at', c.created_at, 'finished_at', c.finished_at,
             'user', public.wfe_user_ref(c.user_id), 'prompt_text', c.prompt_text, 'response_text', c.response_text) AS j
      FROM public.ai_calls c WHERE c.created_at >= d::timestamptz AND c.created_at < (d + 1)::timestamptz
      ORDER BY c.created_at DESC LIMIT 200) z), '[]'::jsonb);
END $$;

-- data reset: configuration and audit (KEEP), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_provider''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''ai_provider'', ''ai_calls''');
  END IF;
END $$;

ALTER TABLE public.ai_provider OWNER TO pmis_definer;
ALTER TABLE public.ai_calls OWNER TO pmis_definer;
REVOKE ALL ON public.ai_provider FROM PUBLIC;
REVOKE ALL ON public.ai_calls FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.ai_provider, public.ai_calls TO pmis_definer;
GRANT SELECT, UPDATE ON public.ai_provider, public.ai_calls TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_cfg()', 'ai_state()', 'admin_set_ai_config(jsonb,text,integer)', 'admin_set_ai_key(text,text)',
                           'ai_key_enc()', 'ai_call_begin(text,text,integer,text)', 'ai_call_finish(uuid,text,integer,text,text)', 'ai_calls_of_day(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ai_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_ai_config(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_ai_key(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_key_enc() TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_call_begin(text, text, integer, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_call_finish(uuid, text, integer, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_calls_of_day(date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_cfg() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_foundation_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'tables', jsonb_build_array('ai_provider', 'ai_calls'),
                           'doors', jsonb_build_array('ai_state', 'admin_set_ai_config', 'admin_set_ai_key', 'ai_key_enc', 'ai_call_begin', 'ai_call_finish', 'ai_calls_of_day')),
        'AI integration foundation (migration 1661). Off by default.');
