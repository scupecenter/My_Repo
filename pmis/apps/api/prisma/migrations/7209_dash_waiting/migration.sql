-- Where sites wait (spec dashboard-kpis SC-21, gap G-D12): for each next milestone (the first open milestone of a site), the sites waiting for readiness, in work, blocked,
-- older than 30 days at that milestone, behind baseline and with an open issue, and the gate name as the hint. Read-only, additive: same scope and rules as the dashboard
-- (the caller's dashboard.view regions), built on the dashboard's own milestone facts (_dms). No setting, grant or table.
-- Waiting = the gate is not open; In work = the gate is open and the milestone is not blocked; Blocked = blocked (as the pipeline counts them).
-- Age = calendar days since the site's previous milestone was achieved (a site with none has no age and is not counted as older).
-- Open issues are counted only for a caller with issues.view, inside the issues scope (null otherwise); same open rule as the dashboard issues section.
CREATE OR REPLACE FUNCTION dash_waiting(p_ref date, p_region integer, p_cluster text, p_scenario text, p_stream text, p_excl boolean, p_view text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; ref date := coalesce(p_ref, public.cal_today()); live boolean; out_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF ref > public.cal_today() THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/ref_date', 'code', 'in_future', 'message', 'The reference date cannot be in the future.'))));
  END IF;
  live := (ref = public.cal_today());
  SELECT * INTO a FROM public.dash_actor_scope();
  PERFORM public.dash_build_view(p_view);
  PERFORM public.dash_core(ref, a.scope, p_region, p_cluster, p_scenario, p_stream, p_excl, NULL, ARRAY['pipeline'], NULL, 'none', a.issue_scope, a.issues_ok, p_view);
  WITH names AS (
    SELECT DISTINCT ON (sd.code) sd.code, sd.name_en, sd.name_ar
    FROM public.stage_definitions sd JOIN public.workflow_definitions wd ON wd.id = sd.workflow_id
    WHERE sd.is_active ORDER BY sd.code, wd.version DESC
  ), vis AS (
    SELECT m.* FROM _dms m JOIN _dsite s ON s.id = m.site_id AND NOT s.cancelled
    WHERE m.state <> 'na' AND (p_stream IS NULL OR m.stream_code = p_stream) AND (p_view IS NULL OR m.code IN (SELECT code FROM _dviewms))
  ), nxt AS (
    SELECT DISTINCT ON (v.site_id) v.site_id, v.code, v.seq, v.base, v.gate_open, v.blocked,
           (SELECT max(p.d) FROM vis p WHERE p.site_id = v.site_id AND p.state = 'done' AND p.seq < v.seq) AS prev_done
    FROM vis v WHERE v.state = 'open' ORDER BY v.site_id, v.seq
  ), iss AS (
    SELECT r.site_id, count(*)::int AS n
    FROM public.register_records r
    WHERE a.issues_ok AND r.register_key = 'issues' AND r.is_current AND r.site_id IN (SELECT site_id FROM nxt)
      AND (a.issue_scope IS NULL OR EXISTS (SELECT 1 FROM public.sites st WHERE st.id = r.site_id AND st.region_id = ANY (a.issue_scope)))
      AND nullif(r.data ->> 'raised_date', '')::date <= ref
      AND (nullif(r.data ->> 'resolution_date', '')::date IS NULL OR nullif(r.data ->> 'resolution_date', '')::date > ref)
      AND (NOT live OR lower(coalesce(r.data ->> 'issue_status', '')) !~ '^(closed|resolved|done|cancel)')
    GROUP BY r.site_id
  ), agg AS (
    SELECT n.code, min(n.seq) AS seq, count(*)::int AS sites,
      count(*) FILTER (WHERE NOT n.gate_open)::int AS waiting,
      count(*) FILTER (WHERE n.gate_open AND NOT n.blocked)::int AS in_work,
      count(*) FILTER (WHERE n.blocked)::int AS blocked,
      count(*) FILTER (WHERE n.prev_done IS NOT NULL AND ref - n.prev_done > 30)::int AS older_30,
      count(*) FILTER (WHERE n.base IS NOT NULL AND n.base < ref)::int AS behind_baseline,
      CASE WHEN a.issues_ok THEN coalesce(sum(i.n), 0)::int END AS open_issues
    FROM nxt n LEFT JOIN iss i ON i.site_id = n.site_id GROUP BY n.code
  ), gate AS (
    SELECT DISTINCT ON (g.to_code) g.to_code, g.name_en, g.name_ar
    FROM public.phase_gate_rules g JOIN public.workflow_definitions wd ON wd.id = g.workflow_id
    WHERE g.is_active ORDER BY g.to_code, wd.version DESC, g.seq
  )
  SELECT jsonb_build_object('ref_date', ref, 'age_days', 30, 'items', coalesce(jsonb_agg(jsonb_build_object(
      'milestone', x.code, 'milestone_name', n.name_en, 'milestone_name_ar', n.name_ar, 'sites', x.sites, 'waiting', x.waiting, 'in_work', x.in_work, 'blocked', x.blocked,
      'older_30', x.older_30, 'behind_baseline', x.behind_baseline, 'open_issues', x.open_issues, 'gate_name', g.name_en, 'gate_name_ar', g.name_ar) ORDER BY x.seq), '[]'::jsonb))
  INTO out_ FROM agg x LEFT JOIN names n ON n.code = x.code LEFT JOIN gate g ON g.to_code = x.code;
  RETURN out_;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_waiting(date, integer, text, text, text, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_waiting(date, integer, text, text, text, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_waiting(date, integer, text, text, text, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_waiting(date, integer, text, text, text, boolean, text) TO pmis_app;
  END IF;
END $$;
