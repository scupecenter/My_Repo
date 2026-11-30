

-- Data reset coverage (0152): the frozen monthly scores are computed snapshots of the project data, so they go with the KPI part like progress_snapshots (DELETE, part kpi, which depends on sites). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
  anchor text := '(''progress_snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''company_score_history''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor progress_snapshots was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''company_score_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, DELETE ON public.company_score_history TO pmis_reset_owner;
