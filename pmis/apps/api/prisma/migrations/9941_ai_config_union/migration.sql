-- 9941_ai_config_union: one admin_set_ai_config accepting every feature switch and
-- preserving the write, ask and governance blocks a connection save does not send.
-- Mirror: db/sql/9941_ai_config_union.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_set_ai_config(jsonb,text,integer)'::regprocedure);
  def := replace(def, '''doc_reading'']', '''doc_reading'',''ask'',''ask_memory'']');
  def := replace(def, '''doc_reading'',''ask'']', '''doc_reading'',''ask'',''ask_memory'']');
  def := replace(def, '''retention_days'']', '''retention_days'',''ask'',''governance'']');
  def := replace(def, 'UPDATE public.settings SET value = CASE WHEN cur ? ''write'' THEN p_body || jsonb_build_object(''write'', cur -> ''write'') ELSE p_body END, updated_by',
    'UPDATE public.settings SET value = p_body || coalesce((SELECT jsonb_object_agg(k, cur -> k) FROM unnest(ARRAY[''write'',''ask'',''governance'']) k WHERE cur ? k AND NOT (p_body ? k)), ''{}''::jsonb), updated_by');
  def := replace(def, 'UPDATE public.settings SET value = p_body, updated_by',
    'UPDATE public.settings SET value = p_body || coalesce((SELECT jsonb_object_agg(k, cur -> k) FROM unnest(ARRAY[''write'',''ask'',''governance'']) k WHERE cur ? k AND NOT (p_body ? k)), ''{}''::jsonb), updated_by');
  EXECUTE def;
END $$;
