-- 12411: AI provider adapters (OpenRouter and the other compatible providers, native Gemini,
-- Azure/Anthropic embeddings shapes, AWS Bedrock SigV4, Google Vertex OAuth, model discovery).
-- The provider settings gain plain, non-secret adapter fields: style (empty = detect from the
-- endpoint host), region + access_key_id (Bedrock), vertex_project + vertex_location (Vertex) and
-- embeddings_endpoint_url (a separate embeddings endpoint, e.g. Voyage AI for Anthropic, which has
-- no embeddings API of its own) and embeddings_key_fallback (the explicit, admin-controlled fallback
-- to the provider key for a same-origin embeddings endpoint; default on, never across origins).
-- Secrets never enter the settings document: the Bedrock secret and the Vertex service-account JSON
-- stay in the one encrypted, write-only key slot per provider kind, and a separate embeddings host
-- gets its own independent sealed slot (ai_embeddings_key below): the embeddings key is sent only to
-- the embeddings endpoint, the provider key only to the provider endpoint (or, with the fallback on,
-- to a same-origin embeddings endpoint).
-- Activation, the external lock, the daily limits and the audit are unchanged: the adapters are
-- reached only through the existing AI doors.
-- Mirror: db/sql/12411_ai_provider_adapters.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Patch the stored function text on fixed anchors (never copy an old body over a newer one):
-- ai_cfg gains the adapter defaults so every reader sees one provider shape, and
-- admin_set_ai_config accepts and validates the new optional fields. Idempotent: a second run
-- finds the fields already there and changes nothing; a missing anchor fails loudly.
DO $$
DECLARE
  def text;
  patched text;
BEGIN
  def := pg_get_functiondef('public.ai_cfg()'::regprocedure);
  IF position('"vertex_project"' in def) = 0 THEN
    patched := replace(def,
      '"timeout_ms": 30000, "embeddings_model": ""}',
      '"timeout_ms": 30000, "embeddings_model": "", "style": "", "region": "", "access_key_id": "", "vertex_project": "", "vertex_location": "", "embeddings_endpoint_url": "", "embeddings_key_fallback": true}');
    IF patched = def THEN
      RAISE EXCEPTION '12411: ai_cfg provider-defaults anchor not found';
    END IF;
    EXECUTE patched;
  END IF;

  def := pg_get_functiondef('public.admin_set_ai_config(jsonb, text, integer)'::regprocedure);
  IF position('embeddings_endpoint_url' in def) = 0 THEN
    patched := replace(def,
      'EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN (''endpoint_url'', ''models'', ''default_model'', ''timeout_ms'', ''embeddings_model''))',
      'EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN (''endpoint_url'', ''models'', ''default_model'', ''timeout_ms'', ''embeddings_model'', ''style'', ''region'', ''access_key_id'', ''vertex_project'', ''vertex_location'', ''embeddings_endpoint_url'', ''embeddings_key_fallback''))');
    IF patched = def THEN
      RAISE EXCEPTION '12411: admin_set_ai_config provider-keys anchor not found';
    END IF;
    def := patched;
    patched := replace(def,
      'OR (p ? ''embeddings_model'' AND (jsonb_typeof(p -> ''embeddings_model'') <> ''string'' OR char_length(p ->> ''embeddings_model'') > 120))',
      'OR (p ? ''embeddings_model'' AND (jsonb_typeof(p -> ''embeddings_model'') <> ''string'' OR char_length(p ->> ''embeddings_model'') > 120))'
      || ' OR (p ? ''style'' AND (jsonb_typeof(p -> ''style'') <> ''string'' OR (p ->> ''style'') NOT IN ('''', ''openai_compatible'', ''openrouter'', ''anthropic'', ''azure_openai'', ''gemini'', ''bedrock'', ''vertex'')))'
      || ' OR (p ? ''region'' AND (jsonb_typeof(p -> ''region'') <> ''string'' OR char_length(p ->> ''region'') > 40 OR (p ->> ''region'') !~ ''^[a-z0-9-]*$''))'
      || ' OR (p ? ''access_key_id'' AND (jsonb_typeof(p -> ''access_key_id'') <> ''string'' OR char_length(p ->> ''access_key_id'') > 128 OR (p ->> ''access_key_id'') !~ ''^[A-Za-z0-9]*$''))'
      || ' OR (p ? ''vertex_project'' AND (jsonb_typeof(p -> ''vertex_project'') <> ''string'' OR char_length(p ->> ''vertex_project'') > 120 OR (p ->> ''vertex_project'') !~ ''^[a-z0-9-]*$''))'
      || ' OR (p ? ''vertex_location'' AND (jsonb_typeof(p -> ''vertex_location'') <> ''string'' OR char_length(p ->> ''vertex_location'') > 40 OR (p ->> ''vertex_location'') !~ ''^[a-z0-9-]*$''))'
      || ' OR (p ? ''embeddings_endpoint_url'' AND (jsonb_typeof(p -> ''embeddings_endpoint_url'') <> ''string'' OR char_length(p ->> ''embeddings_endpoint_url'') > 200'
      || ' OR ((p ->> ''embeddings_endpoint_url'') <> '''' AND (p ->> ''embeddings_endpoint_url'') !~ ''^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$'')'
      || ' OR (prov = ''external'' AND (p ->> ''embeddings_endpoint_url'') <> '''' AND (p ->> ''embeddings_endpoint_url'') NOT LIKE ''https://%''))'
      || ') OR (p ? ''embeddings_key_fallback'' AND jsonb_typeof(p -> ''embeddings_key_fallback'') <> ''boolean'')');
    IF patched = def THEN
      RAISE EXCEPTION '12411: admin_set_ai_config embeddings_model anchor not found';
    END IF;
    EXECUTE patched;
  END IF;
END $$;

-- The independent embeddings key slot (12411): one sealed key per provider kind for the separate
-- embeddings endpoint (e.g. Voyage AI beside an Anthropic chat provider). The API encrypts with its
-- own AAD (ai_embeddings_key); the database only holds ciphertext, no door returns the value, and
-- clearing the provider key (9981) never touches this slot, nor the reverse. Door table like
-- ai_provider: RLS enabled + forced, definer-only policy, app role holds nothing (dual REVOKE
-- guards in app_grants.sql), data-reset KEEP like ai_provider (configuration, not working data).
CREATE TABLE IF NOT EXISTS public.ai_embeddings_key (
  provider    text PRIMARY KEY CHECK (provider IN ('local', 'external')),
  key_enc     text NOT NULL CHECK (key_enc LIKE 'v1:%' AND char_length(key_enc) <= 4000),
  updated_by  uuid,
  updated_at  timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.ai_embeddings_key IS 'AI provider adapters (12411): one embeddings key per provider as AES-256-GCM ciphertext (API-side encryption, AAD ai_embeddings_key), sent only to the separate embeddings endpoint. The plaintext never reaches the database.';
ALTER TABLE public.ai_embeddings_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_embeddings_key FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ai_embeddings_key' AND policyname = 'ai_embeddings_key_door') THEN
    CREATE POLICY ai_embeddings_key_door ON public.ai_embeddings_key FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Set or replace the embeddings key of one provider (admin of ai edit, reason, audit without the value).
CREATE OR REPLACE FUNCTION admin_set_ai_embeddings_key(p_provider text, p_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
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
  INSERT INTO public.ai_embeddings_key (provider, key_enc, updated_by, updated_at) VALUES (p_provider, p_enc, public.app_actor(), clock_timestamp())
  ON CONFLICT (provider) DO UPDATE SET key_enc = EXCLUDED.key_enc, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('ai_embeddings_key_update', 'setting', 'ai.config', NULL, jsonb_build_object('provider', p_provider, 'has_embeddings_key', true), btrim(p_reason));
  RETURN public.ai_state();
END $$;

-- Clear the embeddings key of one provider (admin of ai edit, reason, audit without the value).
-- The sealed row is deleted; the next embeddings call follows the explicit fallback rule only.
CREATE OR REPLACE FUNCTION admin_clear_ai_embeddings_key(p_provider text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  DELETE FROM public.ai_embeddings_key WHERE provider = p_provider;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This provider has no embeddings key to clear.'));
  END IF;
  PERFORM public.log_audit_write('ai_embeddings_key_clear', 'setting', 'ai.config', NULL, jsonb_build_object('provider', p_provider, 'has_embeddings_key', false), btrim(p_reason));
  RETURN public.ai_state();
END $$;

-- The ciphertext of one embeddings key for one call (the API decrypts with the configured key,
-- like ai_key_enc()). Presence is read from the same door; the value never leaves the API.
CREATE OR REPLACE FUNCTION ai_embeddings_key_enc(p_provider text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN RETURN NULL; END IF;
  SELECT key_enc INTO e FROM public.ai_embeddings_key WHERE provider = p_provider;
  RETURN e;
END $$;

-- Data reset: configuration and secrets (KEEP), patched in place (0361 pattern, like ai_provider).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_embeddings_key''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION '12411: data_reset_plan keep-list anchor not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''ai_embeddings_key''');
  END IF;
END $$;

ALTER TABLE public.ai_embeddings_key OWNER TO pmis_definer;
REVOKE ALL ON public.ai_embeddings_key FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_embeddings_key TO pmis_definer;
GRANT SELECT, UPDATE ON public.ai_embeddings_key TO pmis_reset_owner;
DO $$
DECLARE f text; app_roles text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_set_ai_embeddings_key(text,text,text)', 'admin_clear_ai_embeddings_key(text,text)', 'ai_embeddings_key_enc(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_ai_embeddings_key(text, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_clear_ai_embeddings_key(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ai_embeddings_key_enc(text) TO pmis_app;
  END IF;
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF app_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON public.ai_embeddings_key FROM %s', app_roles);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_embeddings_key_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'tables', jsonb_build_array('ai_embeddings_key'),
                           'doors', jsonb_build_array('admin_set_ai_embeddings_key', 'admin_clear_ai_embeddings_key', 'ai_embeddings_key_enc')),
        'Independent sealed embeddings key slot with explicit same-origin fallback (migration 12411).');

-- The provider key slot ceiling and its delete door (12411): the slot now also holds a Vertex
-- service-account JSON or a Bedrock secret JSON, so the plaintext ceiling is 8192 in the API and
-- the sealed ciphertext ceiling here rises from 4000 to 12000 (base64 of the AES-256-GCM envelope
-- of an 8192-byte secret). admin_set_ai_key is patched on its fixed length anchor, idempotently;
-- a missing anchor fails loudly. Clearing the provider key deletes the sealed row (admin of ai
-- edit, reason, audit without the value); the embeddings key slot is untouched, exactly as
-- clearing the embeddings key never touches this slot.
DO $$
DECLARE
  def text;
  patched text;
  con text;
BEGIN
  SELECT conname INTO con
    FROM pg_constraint
   WHERE conrelid = 'public.ai_provider'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%key_enc%4000%';
  IF con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.ai_provider DROP CONSTRAINT %I', con);
    ALTER TABLE public.ai_provider
      ADD CONSTRAINT ai_provider_key_enc_len CHECK (key_enc LIKE 'v1:%' AND char_length(key_enc) <= 12000);
  END IF;

  def := pg_get_functiondef('public.admin_set_ai_key(text, text, text)'::regprocedure);
  IF position('char_length(p_enc) > 4000' in def) > 0 THEN
    patched := replace(def, 'char_length(p_enc) > 4000', 'char_length(p_enc) > 12000');
    IF patched = def THEN
      RAISE EXCEPTION '12411: admin_set_ai_key length anchor not found';
    END IF;
    EXECUTE patched;
  END IF;
END $$;

-- Delete the sealed provider key of one provider (admin of ai edit, reason, audit without the
-- value). The sealed row is deleted; the next call for that provider sends no key.
CREATE OR REPLACE FUNCTION admin_clear_ai_key(p_provider text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wfe_err1('/provider', 'invalid', 'The provider is local or external.');
  END IF;
  DELETE FROM public.ai_provider WHERE provider = p_provider;
  IF NOT FOUND THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This provider has no key to clear.'));
  END IF;
  PERFORM public.log_audit_write('ai_key_clear', 'setting', 'ai.config', NULL, jsonb_build_object('provider', p_provider, 'has_key', false), btrim(p_reason));
  RETURN public.ai_state();
END $$;

GRANT DELETE ON public.ai_provider TO pmis_definer;
DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION admin_clear_ai_key(text, text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION admin_clear_ai_key(text, text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION admin_clear_ai_key(text, text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_clear_ai_key(text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_provider_key_clear_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ai.config', 'tables', jsonb_build_array('ai_provider'),
                           'doors', jsonb_build_array('admin_clear_ai_key')),
        'Sealed provider key delete door and the 8192 key ceiling for service-account JSON (migration 12411).');
