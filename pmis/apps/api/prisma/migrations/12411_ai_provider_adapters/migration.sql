-- 12411: AI provider adapters (OpenRouter and the other compatible providers, native Gemini,
-- Azure/Anthropic embeddings shapes, AWS Bedrock SigV4, Google Vertex OAuth, model discovery).
-- The provider settings gain plain, non-secret adapter fields: style (empty = detect from the
-- endpoint host), region + access_key_id (Bedrock), vertex_project + vertex_location (Vertex) and
-- embeddings_endpoint_url (a separate embeddings endpoint, e.g. Voyage AI for Anthropic, which has
-- no embeddings API of its own). Secrets never enter the settings document: the Bedrock secret and
-- the Vertex service-account JSON stay in the one encrypted, write-only key slot per provider kind.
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
      '"timeout_ms": 30000, "embeddings_model": "", "style": "", "region": "", "access_key_id": "", "vertex_project": "", "vertex_location": "", "embeddings_endpoint_url": ""}');
    IF patched = def THEN
      RAISE EXCEPTION '12411: ai_cfg provider-defaults anchor not found';
    END IF;
    EXECUTE patched;
  END IF;

  def := pg_get_functiondef('public.admin_set_ai_config(jsonb, text, integer)'::regprocedure);
  IF position('embeddings_endpoint_url' in def) = 0 THEN
    patched := replace(def,
      'EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN (''endpoint_url'', ''models'', ''default_model'', ''timeout_ms'', ''embeddings_model''))',
      'EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN (''endpoint_url'', ''models'', ''default_model'', ''timeout_ms'', ''embeddings_model'', ''style'', ''region'', ''access_key_id'', ''vertex_project'', ''vertex_location'', ''embeddings_endpoint_url''))');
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
      || ' OR (prov = ''external'' AND (p ->> ''embeddings_endpoint_url'') <> '''' AND (p ->> ''embeddings_endpoint_url'') NOT LIKE ''https://%'')))');
    IF patched = def THEN
      RAISE EXCEPTION '12411: admin_set_ai_config embeddings_model anchor not found';
    END IF;
    EXECUTE patched;
  END IF;
END $$;
