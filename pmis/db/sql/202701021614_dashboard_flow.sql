-- DB-M Flow facts, contract 0.15.1379. Existing dashboard facts and working-day calendar only.
-- Mirror: db/sql/202701021614_dashboard_flow.sql. No person-level permission or RLS changes.
CREATE OR REPLACE FUNCTION dash_flow(p_ref date, p_region integer, p_cluster text, p_scenario text, p_stream text, p_excl boolean, p_view text, p_weeks integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; ref date := coalesce(p_ref, public.cal_today()); start_week date; out_ jsonb; cycles jsonb; lead_ jsonb;
BEGIN
  IF p_weeks IS NULL OR p_weeks < 2 OR p_weeks > 26 THEN RAISE EXCEPTION 'flow weeks must be 2 to 26'; END IF;
  IF ref > public.cal_today() THEN PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path','/ref_date','code','in_future','message','The reference date cannot be in the future.')))); END IF;
  SELECT * INTO a FROM public.dash_actor_scope();
  PERFORM public.dash_build_view(p_view);
  -- The same orchestration as the dashboard, no snapshot: metrics need the dated completion facts.
  PERFORM public.dash_core(ref, a.scope, p_region, p_cluster, p_scenario, p_stream, p_excl, NULL,
    ARRAY['pipeline','sla'], NULL, 'none', a.issue_scope, a.issues_ok, p_view);
  start_week := date_trunc('week', ref)::date - ((p_weeks - 1) * 7);

  DROP TABLE IF EXISTS _flow_ms;
  CREATE TEMP TABLE _flow_ms ON COMMIT DROP AS
    SELECT m.* FROM _dms m JOIN _dsite s ON s.id = m.site_id AND NOT s.cancelled
    WHERE (p_stream IS NULL OR m.stream_code = p_stream)
      AND (p_view IS NULL OR m.code IN (SELECT code FROM _dviewms))
      AND (NOT p_excl OR NOT EXISTS (
        SELECT 1 FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
        JOIN public.stage_definitions sd ON sd.id = td.stage_id
        WHERE ti.site_id = m.site_id AND sd.code = m.code AND td.is_milestone_task AND ti.admin_override));

  WITH weeks AS (SELECT generate_series(start_week, date_trunc('week', ref)::date, interval '7 days')::date AS d),
  sites AS (SELECT date_trunc('week', d)::date AS d, count(DISTINCT site_id)::int AS n FROM _flow_ms WHERE code = 'MS6' AND state = 'done' AND d >= start_week AND d <= ref GROUP BY 1),
  tasks AS (SELECT date_trunc('week', done_date)::date AS d, count(*)::int AS n FROM _dtask WHERE state = 'approved' AND done_date >= start_week AND done_date <= ref AND (NOT p_excl OR NOT admin_override) GROUP BY 1)
  SELECT jsonb_build_object('ref_date', ref, 'source', 'dated_facts', 'week_start', 'monday', 'weeks', p_weeks,
    'throughput', coalesce(jsonb_agg(jsonb_build_object('week', w.d, 'partial', w.d + 6 > ref, 'sites', coalesce(s.n,0), 'tasks', coalesce(t.n,0)) ORDER BY w.d), '[]'::jsonb))
  INTO out_ FROM weeks w LEFT JOIN sites s ON s.d = w.d LEFT JOIN tasks t ON t.d = w.d;

  WITH starts AS (
    SELECT ti.site_id, sd.code, min(ti.actual_start) AS start_d
    FROM public.task_instances ti JOIN _dsite s ON s.id = ti.site_id AND NOT s.cancelled
    JOIN public.task_definitions td ON td.id = ti.task_def_id
    JOIN public.stage_definitions sd ON sd.id = td.stage_id AND sd.workflow_id = s.wf
    WHERE NOT ti.is_na AND ti.state NOT IN ('na','skipped') AND ti.actual_start <= ref
      AND (NOT p_excl OR NOT ti.admin_override)
    GROUP BY ti.site_id, sd.code
  ), pairs AS (
    SELECT m.code, m.seq, public.dash_wd(s.start_d,m.d) AS wd,
      (s.start_d IS NOT NULL AND m.d >= s.start_d) AS valid
    FROM _flow_ms m LEFT JOIN starts s ON s.site_id = m.site_id AND s.code = m.code WHERE m.state = 'done'
  ), agg AS (
    SELECT code, min(seq) AS seq, count(*) FILTER (WHERE valid AND wd IS NOT NULL)::int AS n,
      count(*) FILTER (WHERE NOT coalesce(valid,false) OR wd IS NULL)::int AS excluded,
      avg(wd) FILTER (WHERE valid AND wd IS NOT NULL) AS mean_wd,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY wd) FILTER (WHERE valid AND wd IS NOT NULL) AS median_wd
    FROM pairs GROUP BY code
  ) SELECT coalesce(jsonb_agg(jsonb_build_object('code',code,'n',n,'excluded',excluded,'mean_wd',mean_wd,'median_wd',median_wd) ORDER BY seq), '[]'::jsonb) INTO cycles FROM agg;

  -- RFI can be outside the selected stage view. Use its dated fact only for the same scoped On-Air site.
  WITH pairs AS (
    SELECT public.dash_wd(r.d,m.d) AS wd, (r.d IS NOT NULL AND m.d >= r.d) AS valid
    FROM _flow_ms m LEFT JOIN _dms r ON r.site_id = m.site_id AND r.code = 'MS4' AND r.state = 'done'
    WHERE m.code = 'MS6' AND m.state = 'done'
      AND (NOT p_excl OR NOT EXISTS (SELECT 1 FROM public.task_instances ti
        JOIN public.task_definitions td ON td.id = ti.task_def_id JOIN public.stage_definitions sd ON sd.id = td.stage_id
        WHERE ti.site_id = m.site_id AND sd.code = 'MS4' AND td.is_milestone_task AND ti.admin_override))
  ) SELECT jsonb_build_object('n',count(*) FILTER (WHERE valid AND wd IS NOT NULL),
      'excluded',count(*) FILTER (WHERE NOT coalesce(valid,false) OR wd IS NULL),
      'mean_wd',avg(wd) FILTER (WHERE valid AND wd IS NOT NULL),
      'median_wd',percentile_cont(0.5) WITHIN GROUP (ORDER BY wd) FILTER (WHERE valid AND wd IS NOT NULL)) INTO lead_ FROM pairs;
  RETURN out_ || jsonb_build_object('cycle',cycles,'lead',lead_);
END $$;

CREATE OR REPLACE FUNCTION flow_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value,updated_at,updated_by INTO s FROM public.settings WHERE key = 'dashboard.flow';
  RETURN jsonb_build_object('enabled',coalesce((s.value->>'enabled')::boolean,true), 'weeks',coalesce((s.value->>'weeks')::int,12),
    'task_series',coalesce((s.value->>'task_series')::boolean,true),
    'version',CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END);
END $$;

CREATE OR REPLACE FUNCTION admin_save_flow_settings(p_enabled boolean,p_weeks integer,p_tasks boolean,p_reason text,p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; aft jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings(key,value,description,updated_at) VALUES('dashboard.flow','{"enabled":true,"weeks":12,"task_series":true}'::jsonb,'Flow metrics tab and weekly window',now()) ON CONFLICT(key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.flow' FOR UPDATE;
  cur := public.flow_settings_json();
  IF p_version IS DISTINCT FROM (cur->>'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL OR p_tasks IS NULL OR p_weeks IS NULL OR p_weeks < 2 OR p_weeks > 26 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',jsonb_build_array(public.reg_err_item('/weeks','invalid','Weeks is 2 to 26, enabled and task_series are booleans.'))));
  END IF;
  UPDATE public.settings SET value=jsonb_build_object('enabled',p_enabled,'weeks',p_weeks,'task_series',p_tasks), updated_at=clock_timestamp(),updated_by=public.app_actor() WHERE key='dashboard.flow';
  aft := public.flow_settings_json();
  PERFORM public.log_audit_write('flow_settings_update','setting','dashboard.flow',cur,aft,btrim(p_reason));
  RETURN aft;
END $$;

-- Restrict execution to the application service account; each existing guard still applies.
ALTER FUNCTION dash_flow(date,integer,text,text,text,boolean,text,integer) OWNER TO sham_definer;
ALTER FUNCTION flow_settings_json() OWNER TO sham_definer;
ALTER FUNCTION admin_save_flow_settings(boolean,integer,boolean,text,integer) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION dash_flow(date,integer,text,text,text,boolean,text,integer), flow_settings_json(), admin_save_flow_settings(boolean,integer,boolean,text,integer) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION dash_flow(date,integer,text,text,text,boolean,text,integer) TO sham_app;
    GRANT EXECUTE ON FUNCTION flow_settings_json(), admin_save_flow_settings(boolean,integer,boolean,text,integer) TO sham_app;
  END IF;
END $$;
