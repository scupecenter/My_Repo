-- Weekly baseline and actual (spec dashboard-kpis OV-10, SC-08, gap G-D03): per milestone, the cumulative sites planned (baseline) and achieved (actual) by week, plus the forecast line.
-- Rules (B-11): weeks start on Monday; the actual line stops at the reference week; rate = achievements in the last 56 days / 8 (sites per week); ECD = reference week + ceil(remaining / rate) weeks;
-- the chart runs to max(reference week + 8 weeks, min(last baseline week or ECD, reference week + 40 weeks)). No rate (zero in 56 days) = no forecast line and no ECD.
-- Read-only, additive: same scope and rules as the dashboard (the caller's dashboard.view regions), built on the dashboard's own milestone facts (_dms). No setting, grant or table.
-- p_milestone NULL = RFI (MS4) and On-Air (MS6); one code = that milestone (the section milestones of SC-08).
CREATE OR REPLACE FUNCTION dash_burnup(p_ref date, p_region integer, p_cluster text, p_scenario text, p_stream text, p_excl boolean, p_view text, p_milestone text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; ref date := coalesce(p_ref, public.cal_today()); tw date; codes text[]; out_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF ref > public.cal_today() THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/ref_date', 'code', 'in_future', 'message', 'The reference date cannot be in the future.'))));
  END IF;
  IF p_milestone IS NOT NULL AND p_milestone !~ '^[A-Z0-9_]{1,16}$' THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/milestone', 'code', 'invalid', 'message', 'Not a milestone code.'))));
  END IF;
  codes := CASE WHEN p_milestone IS NULL THEN ARRAY['MS4','MS6'] ELSE ARRAY[p_milestone] END;
  tw := date_trunc('week', ref)::date;
  SELECT * INTO a FROM public.dash_actor_scope();
  PERFORM public.dash_build_view(p_view);
  PERFORM public.dash_core(ref, a.scope, p_region, p_cluster, p_scenario, p_stream, p_excl, NULL, ARRAY['pipeline'], NULL, 'none', a.issue_scope, a.issues_ok, p_view);
  WITH names AS (
    SELECT DISTINCT ON (sd.code) sd.code, sd.name_en, sd.name_ar
    FROM public.stage_definitions sd JOIN public.workflow_definitions wd ON wd.id = sd.workflow_id
    WHERE sd.is_active ORDER BY sd.code, wd.version DESC
  ), src AS (
    SELECT m.code, m.base, CASE WHEN m.state = 'done' AND m.d <= ref THEN m.d END AS done_d
    FROM _dms m JOIN _dsite s ON s.id = m.site_id AND NOT s.cancelled
    WHERE m.code = ANY (codes) AND m.state <> 'na' AND (p_stream IS NULL OR m.stream_code = p_stream)
      AND (p_view IS NULL OR m.code IN (SELECT code FROM _dviewms))
  ), tot AS (
    SELECT code, count(*)::int AS applicable, count(done_d)::int AS done,
           count(*) FILTER (WHERE done_d > ref - 56)::int AS last56,
           min(date_trunc('week', least(coalesce(base, done_d), coalesce(done_d, base)))::date) AS first_w,
           max(date_trunc('week', base)::date) AS last_base_w
    FROM src GROUP BY code
  ), fc AS (
    SELECT t.*, (applicable - done) AS remaining, (last56 / 8.0) AS rate,
           CASE WHEN applicable - done > 0 AND last56 > 0 THEN tw + 7 * ceil((applicable - done) / (last56 / 8.0))::int END AS ecd
    FROM tot t
  ), span AS (
    SELECT f.*, greatest(f.first_w, tw - 7 * 259) AS from_w,
           greatest(tw + 56, least(greatest(coalesce(f.last_base_w, tw), coalesce(f.ecd, tw)), tw + 280)) AS to_w
    FROM fc f
  ), wk AS (
    SELECT s.code, w::date AS w,
      (SELECT count(*) FROM src x WHERE x.code = s.code AND x.base <= w::date + 6)::int AS base_cum,
      CASE WHEN w::date <= tw THEN (SELECT count(*) FROM src x WHERE x.code = s.code AND x.done_d <= w::date + 6)::int END AS act_cum,
      s
    FROM span s, LATERAL generate_series(s.from_w, s.to_w, interval '7 days') w
  )
  SELECT jsonb_build_object('ref_date', ref, 'week_start', 'monday', 'rate_weeks', 8, 'series', coalesce(jsonb_agg(jsonb_build_object(
      'milestone', k.code, 'milestone_name', n.name_en, 'milestone_name_ar', n.name_ar,
      'applicable', k.applicable, 'done', k.done, 'remaining', k.remaining, 'rate', round(k.rate, 2), 'ecd', k.ecd,
      'weeks', k.weeks) ORDER BY k.code), '[]'::jsonb))
  INTO out_ FROM (
    SELECT sp.code, sp.applicable, sp.done, sp.remaining, sp.rate, sp.ecd,
      (SELECT jsonb_agg(jsonb_build_object('week', w.w, 'baseline', w.base_cum, 'actual', w.act_cum,
         'forecast', CASE WHEN w.w >= tw AND sp.rate > 0 THEN least(sp.applicable, sp.done + ceil(sp.rate * ((w.w - tw) / 7))::int) END) ORDER BY w.w)
       FROM wk w WHERE w.code = sp.code) AS weeks
    FROM span sp
  ) k LEFT JOIN names n ON n.code = k.code;
  RETURN out_;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_burnup(date, integer, text, text, text, boolean, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_burnup(date, integer, text, text, text, boolean, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_burnup(date, integer, text, text, text, boolean, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_burnup(date, integer, text, text, text, boolean, text, text) TO pmis_app;
  END IF;
END $$;
