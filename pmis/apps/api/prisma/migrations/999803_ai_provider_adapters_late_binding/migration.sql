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
