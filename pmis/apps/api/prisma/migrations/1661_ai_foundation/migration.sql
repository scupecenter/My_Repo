-- 1661: AI integration foundation. Off by default, admin-only, removable as one piece.
-- Mirror of this file: apps/api/prisma/migrations/1661_ai_foundation/migration.sql (kept byte-identical).
--
-- WHAT.
--   * Guarded setting `ai.config`: {access, provider, providers{local, external}, external_allowed, fallback, features{...}, per_user_daily,
--     global_daily, keep_text, redact[]}. `access` is the mode the admin chooses: off (no read, no write; the default and the instant kill switch),
--     read (read-only features) or read_write (read and write; write needs read). Changed only through admin_set_ai_config (admin of `ai`, all
--     regions, reason, If-Match, audit; a mode change is an audited config change like any other).
--   * The provider abstraction: `provider` picks the active provider and `providers` holds one entry per provider: endpoint_url (chat-completions-compatible
--     base URL, e.g. a local model server http://gpu-box:11434/v1 in local mode), the per-provider model list and its default_model, and the
--     per-provider timeout_ms. `fallback` lets a failed call try the other provider once; `external_allowed` is the lock that keeps every byte
--     inside the network: an external call (primary or fallback) is refused unless the admin switched it on, and the endpoint rule (external:
--     https on a public address; local: loopback or private addresses only) is checked at save time and again at every call.
--   * Table ai_provider (one row per provider): the provider key, encrypted API-side (AES-256-GCM, the same envelope as outbound destinations);
--     the database only ever holds ciphertext. Never returned; ai_key_enc(provider) hands the ciphertext to the API for a call, like outbound_claim().
--   * Table ai_calls: the per-use audit (who, feature, provider, model, byte counts, status, error). Prompt and response text are stored only when
--     the admin switches keep_text on. Door tables: the app role has no direct grant; reads and writes go through the functions below.
--   * Using a feature needs the `ai` view right (module `ai`, default: no role has it); changing the configuration needs the `ai` edit right for all
--     regions (System Admin by default). No existing role, grant or default changes.
-- Configuration table rules: RLS on, KEEP in data_reset_plan(), pmis_reset_owner grant.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ai.config', '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": []}'::jsonb,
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
  provider    text PRIMARY KEY CHECK (provider IN ('local', 'external')),
  key_enc     text NOT NULL CHECK (key_enc LIKE 'v1:%' AND char_length(key_enc) <= 4000),
  updated_by  uuid,
  updated_at  timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_provider IS 'AI foundation (1661): one provider key per provider as AES-256-GCM ciphertext (API-side encryption, AAD ai_provider). The plaintext never reaches the database.';

CREATE TABLE IF NOT EXISTS ai_calls (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL,
  feature        text NOT NULL CHECK (feature IN ('draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading')),
  provider       text NOT NULL DEFAULT 'local' CHECK (provider IN ('local', 'external')),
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
ALTER TABLE ai_provider FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_calls FORCE ROW LEVEL SECURITY;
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
DECLARE v jsonb; d jsonb := '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": []}'::jsonb;
BEGIN
  -- reader gate (tighten-only): a signed-in user (actor) or any signed job context; no anonymous caller reads the AI configuration.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'ai config requires a session or a job' USING ERRCODE = 'insufficient_privilege'; END IF;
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
      'mine_today', (SELECT count(*) FROM public.ai_calls WHERE created_at >= date_trunc('day', now()) AND user_id = public.app_actor())));
END $$;

CREATE OR REPLACE FUNCTION admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; known text[] := ARRAY['access','provider','providers','external_allowed','fallback','features','per_user_daily','global_daily','keep_text','redact'];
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
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'redact') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 100) THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {access off|read|read_write, provider local|external, providers {local, external} each {endpoint_url (http(s) URL or empty), models (at most 20 names), default_model (empty or one of models), timeout_ms 3000..120000}, external_allowed, fallback, features {draft_text, summarize, nl_search, data_quality, doc_reading}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts)}.');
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

-- A provider key, stored as ciphertext (the API encrypts; the database never sees the plaintext). Reason and audit, no value in the audit.
CREATE OR REPLACE FUNCTION admin_set_ai_key(p_provider text, p_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  IF p_enc IS NULL OR p_enc NOT LIKE 'v1:%' OR char_length(p_enc) > 4000 THEN
    PERFORM public.wfe_err1('/key', 'invalid', 'The key is missing or too long.');
  END IF;
  INSERT INTO public.ai_provider (provider, key_enc, updated_by, updated_at) VALUES (p_provider, p_enc, public.app_actor(), clock_timestamp())
  ON CONFLICT (provider) DO UPDATE SET key_enc = EXCLUDED.key_enc, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('ai_key_update', 'setting', 'ai.config', NULL, jsonb_build_object('provider', p_provider, 'has_key', true), btrim(p_reason));
  RETURN public.ai_state();
END $$;

-- The ciphertext of one provider key for one call (the API decrypts with the configured key, like outbound_claim()).
CREATE OR REPLACE FUNCTION ai_key_enc(p_provider text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN RETURN NULL; END IF;
  SELECT key_enc INTO e FROM public.ai_provider WHERE provider = p_provider;
  RETURN e;
END $$;

-- One AI call starts: the mode (access), the feature switch, the caller's `ai` view right, the provider lock and the daily
-- caps are checked, then the audit row is written (status running). A refusal raises; nothing is written then.
CREATE OR REPLACE FUNCTION ai_call_begin(p_feature text, p_provider text, p_model text, p_request_bytes integer, p_prompt text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg(); keep boolean; v uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'access') = 'off' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF p_feature IS NULL OR p_feature NOT IN ('draft_text','summarize','nl_search','data_quality','doc_reading')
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

-- The call ends: the provider and model actually used (the fallback may have switched them), status and byte counts of the caller's own running row.
CREATE OR REPLACE FUNCTION ai_call_finish(p_id uuid, p_provider text, p_model text, p_status text, p_response_bytes integer, p_error text, p_response text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); keep boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('ok', 'error', 'refused') THEN PERFORM public.wfe_err1('/status', 'invalid', 'Status is ok, error or refused.'); END IF;
  IF p_provider IS NOT NULL AND p_provider NOT IN ('local', 'external') THEN PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.'); END IF;
  keep := coalesce((public.ai_cfg() ->> 'keep_text')::boolean, false);
  UPDATE public.ai_calls
     SET provider = coalesce(p_provider, provider), model = coalesce(left(p_model, 120), model),
         status = p_status, response_bytes = greatest(coalesce(p_response_bytes, 0), 0), error_code = left(p_error, 60),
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
    SELECT c.created_at AS ts, jsonb_build_object('id', c.id, 'feature', c.feature, 'provider', c.provider, 'model', c.model, 'status', c.status, 'error_code', c.error_code,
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
  FOREACH f IN ARRAY ARRAY['ai_cfg()', 'ai_state()', 'admin_set_ai_config(jsonb,text,integer)', 'admin_set_ai_key(text,text,text)',
                           'ai_key_enc(text)', 'ai_call_begin(text,text,text,integer,text)', 'ai_call_finish(uuid,text,text,text,integer,text,text)', 'ai_calls_of_day(date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ai_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_ai_config(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_ai_key(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_key_enc(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_call_begin(text, text, text, integer, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_call_finish(uuid, text, text, text, integer, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_calls_of_day(date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_cfg() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_foundation_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'tables', jsonb_build_array('ai_provider', 'ai_calls'),
                           'doors', jsonb_build_array('ai_state', 'admin_set_ai_config', 'admin_set_ai_key', 'ai_key_enc', 'ai_call_begin', 'ai_call_finish', 'ai_calls_of_day')),
        'AI integration foundation (migration 1661). Off by default.');

-- The side-menu catalogue gains the ai screen (default heading work, after the messages), so a saved layout that holds it is valid. Idempotent.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('ai', 'work', 97, '1661')
ON CONFLICT (key) DO NOTHING;
