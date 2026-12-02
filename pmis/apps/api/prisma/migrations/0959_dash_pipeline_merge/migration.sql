-- 0959_dash_pipeline_merge (contract 0.15.959): the dashboard cards "sites_treemap" and "pipeline_funnel" (0802) leave the card catalogue because the funnel is now
-- a style of the Pipeline card and the treemap is a style of the Region health card (DB-M). Mirror: db/sql/959_dash_pipeline_merge.sql (kept identical).
--
-- Additive in effect: no table, no data, no grant, no permission change. A saved layout that still names a removed card is ignored by the screen
-- (an unknown code is dropped when the rows are built), so nothing breaks and nothing needs rewriting.

-- The two entries leave the catalogue by patching the stored function text (as 0802 added them), never by replacing the whole function.
-- Idempotent: nothing happens when they are already gone. It raises when the function has no regions card to anchor on.
DO $$
DECLARE def text; new_def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
  new_def := regexp_replace(def, '\{"code":"sites_treemap"[^}]*\},\s*', '');
  new_def := regexp_replace(new_def, '\{"code":"pipeline_funnel"[^}]*\},\s*', '');
  IF new_def <> def THEN
    EXECUTE new_def;
  END IF;
END $$;
