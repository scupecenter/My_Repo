-- Biggest slips (spec dashboard-kpis SC-18, gap G-D13): the (site, milestone) pairs that were achieved after their baseline or are still open past it,
-- sorted by slip in calendar days, at most p_limit (default 200). Read-only, additive: same scope and rules as the dashboard (the caller's dashboard.view regions),
-- built on the dashboard's own milestone facts (_dms), so the baseline and the done date are the pipeline's. No setting, grant or table.
CREATE OR REPLACE FUNCTION dash_slips(p_ref date, p_region integer, p_cluster text, p_scenario text, p_stream text, p_excl boolean, p_view text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; ref date := coalesce(p_ref, public.cal_today()); lim integer := coalesce(p_limit, 200); out_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF lim < 1 OR lim > 1000 THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/limit', 'code', 'invalid', 'message', 'The limit is 1 to 1000.'))));
  END IF;
  IF ref > public.cal_today() THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/ref_date', 'code', 'in_future', 'message', 'The reference date cannot be in the future.'))));
  END IF;
  SELECT * INTO a FROM public.dash_actor_scope();
  PERFORM public.dash_build_view(p_view);
  PERFORM public.dash_core(ref, a.scope, p_region, p_cluster, p_scenario, p_stream, p_excl, NULL, ARRAY['pipeline'], NULL, 'none', a.issue_scope, a.issues_ok, p_view);
  WITH names AS (
    SELECT DISTINCT ON (sd.code) sd.code, sd.name_en, sd.name_ar
    FROM public.stage_definitions sd JOIN public.workflow_definitions wd ON wd.id = sd.workflow_id
    WHERE sd.is_active ORDER BY sd.code, wd.version DESC
  ), sl AS (
    SELECT m.site_id, m.code, m.base AS baseline, CASE WHEN m.state = 'done' THEN m.d END AS actual,
           CASE WHEN m.state = 'done' THEN m.d - m.base ELSE ref - m.base END AS slip
    FROM _dms m JOIN _dsite s ON s.id = m.site_id AND NOT s.cancelled
    WHERE m.base IS NOT NULL AND m.state <> 'na' AND (p_stream IS NULL OR m.stream_code = p_stream)
      AND (p_view IS NULL OR m.code IN (SELECT code FROM _dviewms))
      AND ((m.state = 'done' AND m.d > m.base) OR (m.state = 'open' AND m.base < ref))
  ), top AS (
    SELECT * FROM sl ORDER BY slip DESC, site_id, code LIMIT lim
  )
  SELECT jsonb_build_object('ref_date', ref, 'limit', lim, 'total', (SELECT count(*) FROM sl),
    'items', coalesce(jsonb_agg(jsonb_build_object('site_id', t.site_id, 'site_code', st.site_code, 'site_name', st.name, 'site_name_ar', st.name_ar,
      'region_id', st.region_id, 'region_name', rg.name_en, 'region_name_ar', rg.name_ar,
      'milestone', t.code, 'milestone_name', n.name_en, 'milestone_name_ar', n.name_ar,
      'baseline', t.baseline, 'actual', t.actual, 'slip_days', t.slip) ORDER BY t.slip DESC, st.site_code, t.code), '[]'::jsonb))
  INTO out_ FROM top t JOIN public.sites st ON st.id = t.site_id JOIN public.regions rg ON rg.id = st.region_id LEFT JOIN names n ON n.code = t.code;
  RETURN out_;
END $$;
ALTER FUNCTION dash_slips(date,integer,text,text,text,boolean,text,integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION dash_slips(date,integer,text,text,text,boolean,text,integer) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION dash_slips(date,integer,text,text,text,boolean,text,integer) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_slips(date,integer,text,text,text,boolean,text,integer) TO pmis_app;
  END IF;
END $$;
