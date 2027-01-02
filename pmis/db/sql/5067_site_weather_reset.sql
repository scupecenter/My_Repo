-- 5067_site_weather_reset (contract 0.15.5067): data reset coverage for site_weather, the forecast cache that 2770_weather_overlay created.
-- Mirror: db/sql/5067_site_weather_reset.sql (kept identical).
--
-- Why: the data reset (0152) refuses a table without a decision. site_weather had none, so data_reset_core raised "tables without a decision: site_weather", the screen
-- showed an empty plan with an error, and a run was refused (plan_incomplete). The cache is a copy of public forecast data keyed by site, so it goes with the sites part (DELETE).
-- data_reset_plan() and data_reset_core() are accumulating functions: the stored text is patched in place and idempotently (0887 pattern), never redefined from an old base.
-- No table, no policy and no permission key change; one grant of SELECT, DELETE on the cache to the reset owner role.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_weather''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''site_weather''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''site_weather'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.site_weather TO pmis_reset_owner;
