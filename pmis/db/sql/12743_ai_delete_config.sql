-- 12743_ai_delete_config: delete the complete AI configuration from the screen
-- (packages 13/38). Mirror: apps/api/prisma/migrations/12743_ai_delete_config/migration.sql
-- Removes provider keys + embeddings keys and resets ai.config to access OFF with
-- empty providers; ai_calls audit history stays. Admin + reason, audited, no secret
-- value ever in the audit row.
CREATE OR REPLACE FUNCTION public.admin_delete_ai_config(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; had_key boolean := false;
BEGIN
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT value INTO cfg FROM public.settings WHERE key = 'ai.config';
  BEGIN
    DELETE FROM public.ai_provider;
    had_key := FOUND;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  BEGIN
    DELETE FROM public.ai_embeddings_key;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  BEGIN
    DELETE FROM public.ai_discovered_model;
    DELETE FROM public.ai_provider_catalogue;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  BEGIN
    DELETE FROM public.ai_provider_test;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  BEGIN
    DELETE FROM public.ai_write_keys;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
  UPDATE public.settings
     SET value = jsonb_build_object(
       'access', 'off', 'provider', 'local', 'external_allowed', false, 'fallback', false,
       'providers', jsonb_build_object(
         'local', jsonb_build_object('endpoint_url', '', 'models', '[]'::jsonb, 'default_model', '', 'timeout_ms', 30000),
         'external', jsonb_build_object('endpoint_url', '', 'models', '[]'::jsonb, 'default_model', '', 'timeout_ms', 30000)),
       'features', '{"draft_text":false,"summarize":false,"nl_search":false,"data_quality":false,"doc_reading":false,"doc_pdf":false,"ask":false,"ask_memory":false,"semantic_index":false,"visual_inspection":false,"report_summary":false,"report_anomaly":false,"report_variance":false,"report_nl_query":false,"speech":false,"live_translation":false}'::jsonb,
       'per_user_daily', 50, 'global_daily', 500,
       'keep_text', false, 'redact', '[]'::jsonb, 'retention_days', 365),
         version = version + 1, updated_at = now(), updated_by = public.app_actor()
   WHERE key = 'ai.config';
  PERFORM public.log_audit_write('ai_config_delete', 'ai_config', 'ai.config',
    jsonb_build_object('access', coalesce(cfg ->> 'access', 'off')),
    jsonb_build_object('deleted', true, 'access', 'off', 'keys_deleted', had_key),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'access', 'off');
END $$;

DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.admin_delete_ai_config(text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_delete_ai_config(text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_delete_ai_config(text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_delete_ai_config(text) TO pmis_app';
  END IF;
END $$;

-- Packages 13/38/43: widen the AI feature lists for speech + live_translation
-- (OFF by default everywhere) and accept the plain speech/local-fallback
-- provider fields in ai_cfg defaults and admin_set_ai_config validation.
DO $$ BEGIN
  IF to_regclass('public.ai_calls') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.ai_calls DROP CONSTRAINT IF EXISTS ai_calls_feature_check';
    EXECUTE 'ALTER TABLE public.ai_calls ADD CONSTRAINT ai_calls_feature_check CHECK (feature IN ('
      || '''draft_text'',''summarize'',''nl_search'',''data_quality'',''doc_reading'',''doc_pdf'',''ask'',''ask_memory'','
      || '''semantic_index'',''visual_inspection'',''report_summary'',''report_anomaly'',''report_variance'','
      || '''report_nl_query'',''speech'',''live_translation''))';
  END IF;
END $$;
DO $$
DECLARE def text; patched text; fn text;
BEGIN
  IF to_regprocedure('public.ai_cfg()') IS NULL THEN RETURN; END IF;
  FOREACH fn IN ARRAY ARRAY['public.ai_cfg()','public.admin_set_ai_config(jsonb, text, integer)',
                            'public.ai_call_begin(text, text, text, integer, text)'] LOOP
    def := pg_get_functiondef(fn::regprocedure);
    IF position('live_translation' in def) = 0 THEN
      patched := replace(def, '"report_nl_query": false',
        '"report_nl_query": false, "speech": false, "live_translation": false');
      patched := replace(patched, '''report_nl_query''', '''report_nl_query'',''speech'',''live_translation''');
      IF patched = def THEN
        RAISE EXCEPTION '12743: feature-list anchor not found in %', fn;
      END IF;
      EXECUTE patched;
      def := patched;
    END IF;
  END LOOP;

  def := pg_get_functiondef('public.ai_cfg()'::regprocedure);
  IF position('"speech_model"' in def) = 0 THEN
    patched := replace(def, '"discovery_field_map": {}}',
      '"discovery_field_map": {}, "speech_model": "", "tts_model": "", "tts_voice": "", "local_fallbacks": []}');
    IF patched = def THEN
      RAISE EXCEPTION '12743: ai_cfg provider-defaults anchor not found';
    END IF;
    EXECUTE patched;
  END IF;

  def := pg_get_functiondef('public.admin_set_ai_config(jsonb, text, integer)'::regprocedure);
  IF position('speech_model' in def) = 0 THEN
    patched := replace(def, '''discovery_field_map''))',
      '''discovery_field_map'', ''speech_model'', ''tts_model'', ''tts_voice'', ''local_fallbacks''))');
    IF patched = def THEN
      RAISE EXCEPTION '12743: admin_set_ai_config provider-keys anchor not found';
    END IF;
    def := patched;
    patched := replace(def,
      'OR (p ? ''embeddings_key_fallback'' AND jsonb_typeof(p -> ''embeddings_key_fallback'') <> ''boolean'')',
      'OR (p ? ''embeddings_key_fallback'' AND jsonb_typeof(p -> ''embeddings_key_fallback'') <> ''boolean'')'
      || ' OR (p ? ''speech_model'' AND (jsonb_typeof(p -> ''speech_model'') <> ''string'' OR char_length(p ->> ''speech_model'') > 120))'
      || ' OR (p ? ''tts_model'' AND (jsonb_typeof(p -> ''tts_model'') <> ''string'' OR char_length(p ->> ''tts_model'') > 120))'
      || ' OR (p ? ''tts_voice'' AND (jsonb_typeof(p -> ''tts_voice'') <> ''string'' OR char_length(p ->> ''tts_voice'') > 60))'
      || ' OR (p ? ''local_fallbacks'' AND (jsonb_typeof(p -> ''local_fallbacks'') <> ''array'' OR jsonb_array_length(p -> ''local_fallbacks'') > 5'
      || ' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> ''local_fallbacks'') fb WHERE jsonb_typeof(fb) <> ''object'''
      || ' OR EXISTS (SELECT 1 FROM jsonb_object_keys(fb) x WHERE x NOT IN (''endpoint_url'', ''default_model''))'
      || ' OR jsonb_typeof(fb -> ''endpoint_url'') <> ''string'' OR char_length(fb ->> ''endpoint_url'') > 200'
      || ' OR (fb ->> ''endpoint_url'') !~ ''^https?://\S+$'''
      || ' OR jsonb_typeof(fb -> ''default_model'') <> ''string'' OR char_length(fb ->> ''default_model'') > 120)))');
    IF patched = def THEN
      RAISE EXCEPTION '12743: admin_set_ai_config validation anchor not found';
    END IF;
    EXECUTE patched;
  END IF;
END $$;

-- Packages 13/38/43 fingerprint gate on EVERY key door: changing or
-- clearing a provider/embeddings key first switches AI access OFF and
-- deletes the recorded provider-test proofs for that provider, in the
-- same call, so a key can never change under a running, tested
-- configuration. Re-enabling needs a fresh Test on the new fingerprint
-- (the save gate in ai.service) — Draft -> Test -> Enable again.
CREATE OR REPLACE FUNCTION public.ai_key_change_gate(p_provider text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; was text;
BEGIN
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('local', 'external') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'provider must be local or external.'));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  was := coalesce(cfg ->> 'access', 'off');
  IF cfg IS NOT NULL AND was <> 'off' THEN
    UPDATE public.settings
       SET value = jsonb_set(cfg, '{access}', '"off"'::jsonb),
           version = version + 1, updated_at = now(), updated_by = public.app_actor()
     WHERE key = 'ai.config';
  END IF;
  BEGIN
    DELETE FROM public.ai_provider_test WHERE provider = p_provider;
  EXCEPTION WHEN undefined_table OR undefined_column THEN NULL;
  END;
  PERFORM public.log_audit_write('ai_key_change_gate', 'ai_config', 'ai.config',
    jsonb_build_object('access', was, 'provider', p_provider),
    jsonb_build_object('access', 'off', 'provider', p_provider,
      'test_proofs_deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'access_before', was, 'access', 'off');
END $$;
DO $$ BEGIN
  EXECUTE 'ALTER FUNCTION public.ai_key_change_gate(text, text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.ai_key_change_gate(text, text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.ai_key_change_gate(text, text) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.ai_key_change_gate(text, text) TO pmis_app';
  END IF;
END $$;

-- Catalog/tab (points 1-2): the AI packages sit in tab 4 (Artificial
-- intelligence) of the one connector catalog, OFF by default, in the
-- settings registry when that registry is present.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'settings_registry'
         AND column_name IN ('key','group_name','kind','default_value','owner_door',
                             'screen','description','source','updated_at')) < 9 THEN
    RETURN;
  END IF;
  INSERT INTO public.settings_registry
    (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
    ('integrations.connector.ai_assistant', 'integrations', 'object',
     '{"enabled": false, "tab": 4, "package": 13}'::jsonb, 'ai_key_change_gate',
     '/settings/ai', 'AI assistant connector, OFF by default; Draft -> Test fingerprint -> Enable.',
     'packages 13/38/43 AI providers (12743)', now()),
    ('integrations.connector.ai_providers', 'integrations', 'object',
     '{"enabled": false, "tab": 4, "package": 38}'::jsonb, 'ai_key_change_gate',
     '/settings/ai', 'AI providers connector, OFF by default; Draft -> Test fingerprint -> Enable.',
     'packages 13/38/43 AI providers (12743)', now()),
    ('integrations.connector.voice_translation', 'integrations', 'object',
     '{"enabled": false, "tab": 4, "package": 43}'::jsonb, 'ai_key_change_gate',
     '/settings/ai', 'Meeting voice, transcription and live translation connector, OFF by default; Draft -> Test fingerprint -> Enable.',
     'packages 13/38/43 AI providers (12743)', now())
  ON CONFLICT (key) DO NOTHING;
END $$;
