-- 9940_ai_write_config_keep: admin_set_ai_config keeps the stored write block.
-- Mirror: db/sql/9940_ai_write_config_keep.sql (kept byte-identical).
-- The 2020 patch ran before later redefinitions of admin_set_ai_config, so a connection
-- save dropped ai.config.write. Re-apply the preservation after those redefinitions.
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE def text; anchor text := 'UPDATE public.settings SET value = p_body, updated_by';
BEGIN
  def := pg_get_functiondef('public.admin_set_ai_config(jsonb,text,integer)'::regprocedure);
  IF position('cur ? ''write''' IN def) = 0 AND position('jsonb_object_agg(k, cur -> k)' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'admin_set_ai_config: the update anchor was not found'; END IF;
    EXECUTE replace(def, anchor, 'UPDATE public.settings SET value = CASE WHEN cur ? ''write'' THEN p_body || jsonb_build_object(''write'', cur -> ''write'') ELSE p_body END, updated_by');
  END IF;
END $$;
