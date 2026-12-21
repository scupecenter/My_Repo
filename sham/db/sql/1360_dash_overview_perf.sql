-- 1360_dash_overview_perf (contract 0.15.1360): the dashboard calculation reads the setting "partial credit" once per call, not once per task row.
-- Mirror: db/sql/1360_dash_overview_perf.sql (kept identical).
--
-- progress_partial_credit() is a STABLE SECURITY DEFINER SQL function with a fixed search_path, so PostgreSQL cannot inline it and ran it once for every row of the
-- item-count query behind dash_overview (42,832 calls, about 300 ms of a 1.3 s call on 1000 sites, measured in CI). Written as a scalar sub-select, it is an
-- uncorrelated InitPlan that runs once per statement. The value is the same (a STABLE function sees one snapshot inside a statement), so every result is identical.
--
-- No table, data, grant or permission change. The functions are patched by their stored text (as 0959 does), never replaced whole; owner and grants stay.
-- Idempotent: an already wrapped call is normalised first, so a second run changes nothing. It raises when no function calls the setting.
DO $$
DECLARE r record; def text; new_def text; seen int := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.prosrc LIKE '%progress_partial_credit()%'
      AND p.proname NOT IN ('progress_partial_credit', 'progress_partial_credit_json', 'admin_save_progress_partial_credit')
  LOOP
    seen := seen + 1;
    def := pg_get_functiondef(r.oid);
    new_def := replace(replace(def, '(SELECT public.progress_partial_credit())', 'public.progress_partial_credit()'),
                       'public.progress_partial_credit()', '(SELECT public.progress_partial_credit())');
    IF new_def <> def THEN
      EXECUTE new_def;
    END IF;
  END LOOP;
  IF seen = 0 THEN RAISE EXCEPTION '1360_dash_overview_perf: no function calls progress_partial_credit()'; END IF;
END $$;
