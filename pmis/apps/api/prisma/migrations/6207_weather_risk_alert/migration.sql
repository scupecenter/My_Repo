-- 6207_weather_risk_alert (ML-04): the cached forecast raises an alert for the sites of the Daily Plan. Additive. No new table, provider, role or permission key.
-- Mirror: db/sql/6207_weather_risk_alert.sql (kept identical to prisma/migrations/6207_weather_risk_alert/migration.sql).
--
-- The forecast cache (site_weather, 2770) and the thresholds (weather.config: rain_mm, wind_kmh, heat_c) existed, and the browser turned them into a risk chip per plan
-- row (lib/weather.ts risksOf), but nothing on the server read them: a storm day was seen only by someone who opened the plan. weather_risk_job_run() is the daily step.
-- It does nothing while the overlay is off (weather.config enabled = false). For the plan of today and of the next working day, in every region, it takes the sites in the
-- plan (live or frozen rows, not removed) whose cached forecast day of that date crosses a threshold (the rule of risksOf: rain_mm or a storm; the larger of wind and gust;
-- tmax), and tells the entry holders of the region (dp_holders, the holders the reminder of 0149 uses) with ONE in-app notification per region and plan date (link to that
-- plan), listing up to 10 site codes and what threatens each, in the user's language. A repeat run the same day adds nothing. One audit row `weather_risk_alert_job`
-- (no actor, via job) holds the counts. A plan row is never changed, and a person decides whether to postpone (reason/remark stay theirs).
-- Answers only inside the signed job context `weather_risk_alert` with no signed-in person (log_ctx_values()); a person, an admin included, another job or a plain request is
-- refused with insufficient_privilege. Owner pmis_definer, REVOKE PUBLIC, EXECUTE to pmis_app only for the run door.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION weather_risk_job_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.log_ctx_values();
BEGIN
  IF public.app_actor() IS NOT NULL OR coalesce(c ->> 'via', '') <> 'job' OR coalesce(c ->> 'job_name', '') <> 'weather_risk_alert' THEN
    RAISE EXCEPTION 'this function is for the weather_risk_alert job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- The planned sites of one region and date whose cached forecast crosses a threshold: [{site_code, risks: [rain|wind|heat]}], by site code.
CREATE OR REPLACE FUNCTION weather_risk_job_sites(p_region integer, p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; rain numeric; wind numeric; heat numeric;
BEGIN
  PERFORM public.weather_risk_job_gate();
  cfg := public.weather_config_json();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN '[]'::jsonb; END IF;
  rain := (cfg ->> 'rain_mm')::numeric; wind := (cfg ->> 'wind_kmh')::numeric; heat := (cfg ->> 'heat_c')::numeric;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('site_code', q.site_code, 'risks', q.risks) ORDER BY q.site_code COLLATE "C") FROM (
      SELECT s.site_code, to_jsonb(array_remove(ARRAY[
               CASE WHEN coalesce((d ->> 'rain_mm')::numeric, 0) >= rain OR d ->> 'cond' = 'storm' THEN 'rain' END,
               CASE WHEN greatest(coalesce((d ->> 'wind_kmh')::numeric, 0), coalesce((d ->> 'gust_kmh')::numeric, 0)) >= wind THEN 'wind' END,
               CASE WHEN coalesce((d ->> 'tmax')::numeric, -99) >= heat THEN 'heat' END], NULL)) AS risks
        FROM (SELECT DISTINCT e ->> 'site_code' AS code FROM jsonb_array_elements(public.dp_rows(p_region, p_date)) e) pr
        JOIN public.sites s ON s.site_code = pr.code AND s.is_active
        JOIN public.site_weather w ON w.site_id = s.id
        CROSS JOIN LATERAL jsonb_array_elements(w.forecast) d
       WHERE d ->> 'date' = to_char(p_date, 'YYYY-MM-DD')) q
    WHERE jsonb_array_length(q.risks) > 0), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION weather_risk_job_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  today date := public.cal_today(); nxt date; dts date[]; d date; g record; sites jsonb; codes text; n integer := 0; w integer; lnk text; ten text; tar text; ben text; bar text;
  total integer := 0; regions integer := 0;
BEGIN
  PERFORM public.weather_risk_job_gate();
  IF NOT coalesce((public.weather_config_json() ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  nxt := public.cal_add_workdays(today, 1);
  dts := ARRAY[today, nxt];
  FOREACH d IN ARRAY dts LOOP
    CONTINUE WHEN d = nxt AND nxt = today;
    FOR g IN SELECT r.id AS region_id, r.name_en, r.name_ar FROM public.regions r ORDER BY r.id LOOP
      sites := public.weather_risk_job_sites(g.region_id, d);
      CONTINUE WHEN jsonb_array_length(sites) = 0;
      SELECT string_agg(x ->> 'site_code' || ' (' || (SELECT string_agg(rk, '/' ORDER BY rk) FROM jsonb_array_elements_text(x -> 'risks') rk) || ')', ', ')
        INTO codes FROM (SELECT x FROM jsonb_array_elements(sites) x LIMIT 10) t(x);
      lnk := '/my-work/daily-plan?date=' || to_char(d, 'YYYY-MM-DD') || '&region=' || g.region_id;
      ten := 'Weather risk on the plan of ' || to_char(d, 'YYYY-MM-DD') || ': ' || jsonb_array_length(sites) || ' site(s)';
      tar := 'مخاطر طقس في خطة ' || to_char(d, 'YYYY-MM-DD') || ': ' || jsonb_array_length(sites) || ' موقع';
      ben := g.name_en || ': ' || codes || '. The forecast crosses a threshold of Settings > Screens > Weather. Check the plan and postpone where needed.';
      bar := coalesce(g.name_ar, g.name_en) || ': ' || codes || '. التوقعات تتجاوز حدًا في الإعدادات > الشاشات > الطقس. راجع الخطة وأجّل عند الحاجة.';
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
      SELECT h.user_id, 'in_app', 'alert_rule', CASE WHEN ux.locale = 'ar' THEN tar ELSE ten END, CASE WHEN ux.locale = 'ar' THEN bar ELSE ben END, lnk, g.region_id, 'daily_plan'
        FROM public.dp_holders(g.region_id, 'entry') h
        JOIN public.users ux ON ux.id = h.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
       WHERE NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = lnk
                           AND x.created_at >= date_trunc('day', clock_timestamp()));
      GET DIAGNOSTICS w = ROW_COUNT;
      n := n + w;
      IF w > 0 THEN total := total + jsonb_array_length(sites); regions := regions + 1; END IF;
    END LOOP;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.log_audit_write('weather_risk_alert_job', 'weather', NULL, NULL, jsonb_build_object('plans', regions, 'sites', total, 'notifications', n), 'Automatic weather risk alert');
  END IF;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['weather_risk_job_gate()', 'weather_risk_job_sites(integer,date)', 'weather_risk_job_run()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION weather_risk_job_sites(integer, date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION weather_risk_job_run() TO pmis_app;
  END IF;
END $$;
