-- 999803: late binding for 12411_ai_provider_adapters (carrier #4056), renumbered from 99983
-- on 2026-12-24 because 99983 is paste_cap_display on main 084ebe16afe3; 999803 verified
-- free on main and in migration-reservations.md, sorts after 99979 and before 99981 and
-- the 9998 definer patch. Earlier renumber: 99988 -> 99983 on 2026-12-22 (#4052 took 99988).
-- Mirror: db/sql/999803_ai_provider_adapters_late_binding.sql (kept byte-identical).
--
-- WHY. Migrations apply in lexicographic name order (migration-reservations.md), so 12411
-- replays before 1661/9735/9937 and the later definers of ai_cfg / admin_set_ai_config
-- overwrite the adapter patch: on a fresh install the provider settings then refuse the
-- adapter fields (style, region, access_key_id, vertex_project, vertex_location,
-- embeddings_endpoint_url, embeddings_key_fallback) the API saves, and every AI config
-- save answers 422 on /providers/<kind>. 999803 sorts after the ai_cfg definers (1661/9735/9937/9970/9984) and before the 9998 definer patch; 99995 is the durable job queue in #4282
-- (catalogue only, defines no ai function; the later data_reset_plan definers patch in place) and
-- re-applies exactly that patch, idempotently: on an existing install where 12411
-- applied last, each step finds its work already in place and changes nothing. The
-- embeddings key table and doors of 12411 are created by 12411 itself and are not
-- redefined here; no secret, grant or default changes.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  patched text;
BEGIN
  def := pg_get_functiondef('public.ai_cfg()'::regprocedure);
  IF position('"vertex_project"' in def) = 0 THEN
    patched := replace(def,
      '"timeout_ms": 30000, "embeddings_model": ""}',
      '"timeout_ms": 30000, "embeddings_model": "", "style": "", "region": "", "access_key_id": "", "vertex_project": "", "vertex_location": "", "embeddings_endpoint_url": "", "embeddings_key_fallback": true, "discovery_field_map": {}}');
    IF patched = def THEN
      RAISE EXCEPTION '12411: ai_cfg provider-defaults anchor not found';
    END IF;
    EXECUTE patched;
  END IF;

  def := pg_get_functiondef('public.admin_set_ai_config(jsonb, text, integer)'::regprocedure);
  IF position('embeddings_endpoint_url' in def) = 0 THEN
    patched := replace(def,
      'EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN (''endpoint_url'', ''models'', ''default_model'', ''timeout_ms'', ''embeddings_model''))',
      'EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN (''endpoint_url'', ''models'', ''default_model'', ''timeout_ms'', ''embeddings_model'', ''style'', ''region'', ''access_key_id'', ''vertex_project'', ''vertex_location'', ''embeddings_endpoint_url'', ''embeddings_key_fallback'', ''discovery_field_map''))');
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
      || ') OR (p ? ''embeddings_key_fallback'' AND jsonb_typeof(p -> ''embeddings_key_fallback'') <> ''boolean'')'
      || ' OR (p ? ''discovery_field_map'' AND (jsonb_typeof(p -> ''discovery_field_map'') <> ''object'''
      || ' OR EXISTS (SELECT 1 FROM jsonb_each(p -> ''discovery_field_map'') e WHERE e.key NOT IN (''id'', ''name'', ''owner'', ''context_tokens'', ''capabilities'', ''status'')'
      || ' OR jsonb_typeof(e.value) <> ''string'' OR char_length(e.value #>> ''{}'') > 80'
      || ' OR (e.value #>> ''{}'') !~ ''^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$'')))');
    IF patched = def THEN
      RAISE EXCEPTION '12411: admin_set_ai_config embeddings_model anchor not found';
    END IF;
    EXECUTE patched;
  END IF;
END $$;

-- Data reset keep-list (12411 step, re-applied after every later data_reset_plan definer).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_embeddings_key''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION '12411: data_reset_plan keep-list anchor not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''ai_embeddings_key''');
  END IF;
END $$;

-- Packages 13/38/43 late binding: speech + live_translation feature lists and
-- speech/local-fallback provider fields, re-applied after the final ai_cfg /
-- admin_set_ai_config / ai_call_begin definers (12743 replays before them).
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
  FOREACH fn IN ARRAY ARRAY['public.ai_cfg()','public.admin_set_ai_config(jsonb, text, integer)',
                            'public.ai_call_begin(text, text, text, integer, text)'] LOOP
    def := pg_get_functiondef(fn::regprocedure);
    IF position('live_translation' in def) = 0 THEN
      patched := replace(def, '"report_nl_query": false',
        '"report_nl_query": false, "speech": false, "live_translation": false');
      patched := replace(patched, '''report_nl_query''', '''report_nl_query'',''speech'',''live_translation''');
      IF patched = def THEN
        RAISE EXCEPTION '12743 late binding: feature-list anchor not found in %', fn;
      END IF;
      EXECUTE patched;
    END IF;
  END LOOP;
  def := pg_get_functiondef('public.ai_cfg()'::regprocedure);
  IF position('"speech_model"' in def) = 0 THEN
    patched := replace(def, '"discovery_field_map": {}}',
      '"discovery_field_map": {}, "speech_model": "", "tts_model": "", "tts_voice": "", "local_fallbacks": []}');
    IF patched = def THEN RAISE EXCEPTION '12743 late binding: ai_cfg anchor not found'; END IF;
    EXECUTE patched;
  END IF;
  def := pg_get_functiondef('public.admin_set_ai_config(jsonb, text, integer)'::regprocedure);
  IF position('speech_model' in def) = 0 THEN
    patched := replace(def, '''discovery_field_map''))',
      '''discovery_field_map'', ''speech_model'', ''tts_model'', ''tts_voice'', ''local_fallbacks''))');
    IF patched = def THEN RAISE EXCEPTION '12743 late binding: provider-keys anchor not found'; END IF;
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
    IF patched = def THEN RAISE EXCEPTION '12743 late binding: validation anchor not found'; END IF;
    EXECUTE patched;
  END IF;
END $$;

-- Packages 13/38: no arbitrary model-list ceiling. Discovery follows native
-- pagination to the last page, so the saved model list may hold every model
-- the provider offers; the old 20-name cap in admin_set_ai_config is removed
-- on its fixed anchor, idempotently.
DO $$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('public.admin_set_ai_config(jsonb, text, integer)'::regprocedure);
  IF position('jsonb_array_length(p -> ''models'') > 20' in def) > 0 THEN
    patched := replace(def, 'jsonb_array_length(p -> ''models'') > 20', 'false');
    patched := replace(patched, 'models (at most 20 names)', 'models (every discovered name)');
    patched := replace(patched, 'models (at most 20 names of 1..120 chars)', 'models (names of 1..120 chars)');
    IF patched = def THEN RAISE EXCEPTION '999803: models ceiling anchor not found'; END IF;
    EXECUTE patched;
  END IF;
END $$;


-- Fresh replay order: 12411 sorts before 1661, so its ai_provider key-ceiling
-- step is guarded there and re-applied here after 1661 creates the table:
-- ciphertext ceiling 12000 (Vertex/Bedrock JSON in the sealed slot), the
-- admin_set_ai_key length anchor, and DELETE for the clear door. The
-- data-reset keep-list for the catalogue/test tables is also re-applied
-- after every later data_reset_plan definer.
DO $$
DECLARE def text; patched text; con text;
BEGIN
  IF to_regclass('public.ai_provider') IS NOT NULL THEN
    SELECT conname INTO con FROM pg_constraint
     WHERE conrelid = 'public.ai_provider'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%key_enc%4000%';
    IF con IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.ai_provider DROP CONSTRAINT %I', con);
      EXECUTE 'ALTER TABLE public.ai_provider ADD CONSTRAINT ai_provider_key_enc_len CHECK (key_enc LIKE ''v1:%'' AND char_length(key_enc) <= 12000)';
    END IF;
    EXECUTE 'GRANT DELETE ON public.ai_provider TO pmis_definer';
  END IF;
  IF to_regprocedure('public.admin_set_ai_key(text, text, text)') IS NOT NULL THEN
    def := pg_get_functiondef('public.admin_set_ai_key(text, text, text)'::regprocedure);
    IF position('char_length(p_enc) > 4000' in def) > 0 THEN
      patched := replace(def, 'char_length(p_enc) > 4000', 'char_length(p_enc) > 12000');
      IF patched = def THEN RAISE EXCEPTION '999803: admin_set_ai_key length anchor not found'; END IF;
      EXECUTE patched;
    END IF;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH con IN ARRAY ARRAY['ai_provider_catalogue', 'ai_discovered_model', 'ai_provider_test'] LOOP
    IF position(quote_literal(con) IN def) = 0 THEN
      IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION '999803: data_reset_plan keep-list anchor not found'; END IF;
      def := replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ' || quote_literal(con));
      EXECUTE def;
      def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    END IF;
  END LOOP;
END $$;

-- Catalog/tab (points 1-2) late binding: 12743 replays before the
-- settings registry (9639) in lexicographic order, so its guarded seed
-- is skipped on a fresh install. This migration sorts after 9639 and
-- declares the three AI connectors in tab 4, OFF by default; the
-- ON CONFLICT keeps an existing declaration untouched.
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
     'packages 13/38/43 AI providers (999803)', now()),
    ('integrations.connector.ai_providers', 'integrations', 'object',
     '{"enabled": false, "tab": 4, "package": 38}'::jsonb, 'ai_key_change_gate',
     '/settings/ai', 'AI providers connector, OFF by default; Draft -> Test fingerprint -> Enable.',
     'packages 13/38/43 AI providers (999803)', now()),
    ('integrations.connector.voice_translation', 'integrations', 'object',
     '{"enabled": false, "tab": 4, "package": 43}'::jsonb, 'ai_key_change_gate',
     '/settings/ai', 'Meeting voice, transcription and live translation connector, OFF by default; Draft -> Test fingerprint -> Enable.',
     'packages 13/38/43 AI providers (999803)', now())
  ON CONFLICT (key) DO NOTHING;
END $$;
