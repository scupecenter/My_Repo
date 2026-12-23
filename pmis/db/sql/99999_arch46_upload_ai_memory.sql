-- ARCH46-24 (2026-12-21): upload/AI memory exhaustion joins Settings > Security >
-- Limits. The parser ceilings that sat in app.factory as literals (general JSON
-- 100kb, AI doc-reading 15mb, AI visual-inspection 56mb, inbound file 8mb) and
-- the in-flight heavy-payload budget (threshold, concurrency, reserved bytes,
-- enforced before any body is read; refusal is 429 memory_budget_exceeded with
-- no allocation and no writes) become ops.limits keys an admin can raise or
-- remove (0 removes a ceiling/cap). Defaults are exactly the numbers the code
-- used before, so a fresh install behaves as it did.
-- Numbered 99999: verified free on main 5d72fe44 and in #4051 (99995) on
-- 2026-12-21; sorts after 99998, whose catalogue patch it extends the same way.
DO $$
DECLARE
  d text;
  d2 text;
  e text;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  FOREACH e IN ARRAY ARRAY[
    E'),\n    jsonb_build_object(''key'', ''upload.json_max_kb'', ''group'', ''uploads'', ''unit'', ''kb'', ''default'', 100, ''min'', 0, ''max'', 10240))',
    E'),\n    jsonb_build_object(''key'', ''upload.ai_doc_json_max_mb'', ''group'', ''uploads'', ''unit'', ''mb'', ''default'', 15, ''min'', 0, ''max'', 256))',
    E'),\n    jsonb_build_object(''key'', ''upload.ai_visual_json_max_mb'', ''group'', ''uploads'', ''unit'', ''mb'', ''default'', 56, ''min'', 0, ''max'', 512))',
    E'),\n    jsonb_build_object(''key'', ''upload.inbound_file_max_mb'', ''group'', ''uploads'', ''unit'', ''mb'', ''default'', 8, ''min'', 0, ''max'', 256))',
    E'),\n    jsonb_build_object(''key'', ''upload.heavy_threshold_kb'', ''group'', ''uploads'', ''unit'', ''kb'', ''default'', 1024, ''min'', 0, ''max'', 65536))',
    E'),\n    jsonb_build_object(''key'', ''upload.heavy_max_concurrent'', ''group'', ''uploads'', ''unit'', ''requests'', ''default'', 8, ''min'', 0, ''max'', 256))',
    E'),\n    jsonb_build_object(''key'', ''upload.heavy_memory_budget_mb'', ''group'', ''uploads'', ''unit'', ''mb'', ''default'', 256, ''min'', 0, ''max'', 8192))'
  ] LOOP
    IF position(split_part(split_part(e, '''key'', ''', 2), '''', 1) IN d) > 0 THEN CONTINUE; END IF;
    d2 := regexp_replace(d, '\)\)(\s*\$function\$\s*)$', e || '\1');
    IF d2 = d THEN RAISE EXCEPTION 'ops_limits_catalogue(): the end of the limit list was not found'; END IF;
    d := d2;
  END LOOP;
  EXECUTE d;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('arch46_upload_ai_memory_applied', 'workflow', NULL,
        jsonb_build_object('limits', jsonb_build_array('upload.json_max_kb', 'upload.ai_doc_json_max_mb',
          'upload.ai_visual_json_max_mb', 'upload.inbound_file_max_mb', 'upload.heavy_threshold_kb',
          'upload.heavy_max_concurrent', 'upload.heavy_memory_budget_mb'),
          'setting', 'ops.limits'),
        'ARCH46-24: upload/AI parser ceilings and heavy-payload memory budget join Settings (migration 99999).');
