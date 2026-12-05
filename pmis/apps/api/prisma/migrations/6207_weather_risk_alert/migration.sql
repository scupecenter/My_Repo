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
  IF NOT public.job_enabled('weather_poor_access') THEN RETURN 0; END IF;  -- the admin toggle of the scheduler registry (Settings > Schedules)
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
  -- Poor-access leg (kept from the sibling work of PR 3000): every live site (not only the Daily Plan) whose forecast of today or the next day blocks access (rain or wind)
  -- gets one in-app notice per entry holder, site and day (kind weather_poor_access, link to the site page). A site already named in the plan notice of that day is skipped.
  FOR g IN SELECT * FROM public.weather_poor_access_days(NULL) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(public.dp_rows(g.region_id, g.day)) e WHERE e ->> 'site_code' = g.site_code);
    ten := 'Poor site access: ' || g.site_code || ' - ' || to_char(g.day, 'YYYY-MM-DD');
    tar := 'صعوبة الوصول إلى الموقع: ' || g.site_code || ' - ' || to_char(g.day, 'YYYY-MM-DD');
    ben := 'The forecast for ' || g.site_code || ' on ' || to_char(g.day, 'YYYY-MM-DD') || ' blocks access: ' || array_to_string(g.risks, ', ') || '. Check the forecast on the site page before sending a team.';
    bar := 'توقعات ' || g.site_code || ' بتاريخ ' || to_char(g.day, 'YYYY-MM-DD') || ' تعيق الوصول: ' || array_to_string(g.risks, ', ') || '. راجع التوقعات في صفحة الموقع قبل إرسال فريق.';
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
    SELECT h.user_id, 'in_app', 'weather_poor_access', CASE WHEN ux.locale = 'ar' THEN tar ELSE ten END, CASE WHEN ux.locale = 'ar' THEN bar ELSE ben END, '/sites/' || g.site_id::text, g.region_id, 'weather'
      FROM public.dp_holders(g.region_id, 'entry') h
      JOIN public.users ux ON ux.id = h.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'weather_poor_access' AND x.link = '/sites/' || g.site_id::text
                         AND x.title IN (ten, tar) AND x.created_at >= date_trunc('day', clock_timestamp() - interval '2 days'));
    GET DIAGNOSTICS w = ROW_COUNT;
    n := n + w;
  END LOOP;
  IF n > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, after, reason) VALUES ('weather_risk_alert_job', 'weather', jsonb_build_object('plans', regions, 'sites', total, 'notifications', n), 'Automatic weather risk alert');
  END IF;
  RETURN n;
END $$;

-- 4. the plan flag (ported from the sibling work of PR 3000): the live sites of a region whose cached forecast blocks access today or tomorrow (rain or wind; heat alone does not block)
-- Internal read: owner pmis_definer, REVOKE PUBLIC, NOT granted to pmis_app; only dp_needs_action (also pmis_definer) calls it, after its entry check.
CREATE OR REPLACE FUNCTION weather_poor_access_days(p_region integer DEFAULT NULL)
RETURNS TABLE (site_id uuid, site_code text, region_id integer, day date, risks text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH c AS (SELECT public.weather_config_json() AS j)
  SELECT s.id, s.site_code, s.region_id, d.day, d.risks
    FROM public.site_weather w
    JOIN public.sites s ON s.id = w.site_id
    CROSS JOIN c
    CROSS JOIN LATERAL (
      SELECT (e ->> 'date')::date AS day,
             ARRAY_REMOVE(ARRAY[
               CASE WHEN coalesce((e ->> 'rain_mm')::numeric, 0) >= (c.j ->> 'rain_mm')::int OR (e ->> 'cond') = 'storm' THEN 'rain' END,
               CASE WHEN greatest(coalesce((e ->> 'wind_kmh')::numeric, 0), coalesce((e ->> 'gust_kmh')::numeric, 0)) >= (c.j ->> 'wind_kmh')::int THEN 'wind' END,
               CASE WHEN coalesce((e ->> 'tmax')::numeric, -999) >= (c.j ->> 'heat_c')::int THEN 'heat' END], NULL) AS risks
        FROM jsonb_array_elements(w.forecast) e
       WHERE (e ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$') d
   WHERE coalesce((c.j ->> 'enabled')::boolean, false)
     AND s.is_active AND s.overall_status IN ('not_started', 'in_progress', 'on_hold')
     AND (p_region IS NULL OR s.region_id = p_region)
     AND d.day IN ((now() AT TIME ZONE 'Africa/Tripoli')::date, (now() AT TIME ZONE 'Africa/Tripoli')::date + 1)
     AND ('rain' = ANY (d.risks) OR 'wind' = ANY (d.risks))
   ORDER BY s.site_code, d.day
$$;

-- 5. dp_needs_action (0826 section 3, plus the blockers of 1077) gains the top-level 'weather' key. Patched in place from its current definition, like 1077, so
-- the blockers of every candidate and the discipline and sites parts stay exactly as they are.
DO $$
DECLARE
  def text := pg_get_functiondef('public.dp_needs_action(integer)'::regprocedure);
  a1 text := E'prob.n > 0)), ''[]''::jsonb));';
  b1 text := E'prob.n > 0)), ''[]''::jsonb),\n    ''weather'', coalesce((SELECT jsonb_agg(jsonb_build_object(''site_id'', w.site_id, ''site_code'', w.site_code, ''day'', w.day, ''risks'', w.risks) ORDER BY w.site_code, w.day)\n      FROM public.weather_poor_access_days(p_region) w), ''[]''::jsonb));';
BEGIN
  IF position('weather_poor_access_days' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a1, ''))) / length(a1) <> 1 THEN RAISE EXCEPTION 'dp_needs_action(): the result tail is not where it was'; END IF;
    EXECUTE replace(def, a1, b1);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['weather_risk_job_gate()', 'weather_risk_job_sites(integer,date)', 'weather_risk_job_run()', 'weather_poor_access_days(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION weather_risk_job_sites(integer, date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION weather_risk_job_run() TO pmis_app;
  END IF;
END $$;

-- The toggle: one row of the scheduler registry (1097), so a System Admin switches the weather alerts (plan notice and poor-access notice) on or off in Settings > Schedules. A missing row means ON.
INSERT INTO job_registry (code, label_en, label_ar, cadence)
VALUES ('weather_poor_access', 'Weather alerts (poor access)', 'تنبيهات الطقس (تعذّر الوصول)', 'daily')
ON CONFLICT (code) DO NOTHING;
