-- 9372_ml04_weather_alerts (ML-04): the cached forecast now fires. The server caches forecasts (2770) and the web computes risk verdicts
-- (lib/weather.ts, WeatherBadge), but nothing read the cache on a schedule. Two legs, both reading the same cached rows:
--   1. weather_poor_access_notify(): the daily job notifies the entry holders of a live site whose forecast blocks access today or tomorrow.
--   2. dp_needs_action() gains a top-level 'weather' array (patched in place, so the 1077 blockers stay), so the Create-plan dialog shows the poor-access sites of the region beside the
--      sites that need action for open work or an open problem (a per-row weather badge already exists in the browser; this is the server flag).
-- Mirror: db/sql/9372_ml04_weather_alerts.sql (kept identical to prisma/migrations/9372_ml04_weather_alerts/migration.sql).
--
-- The risk rule is the web's risksOf/accessOf (lib/weather.ts), written once in weather_poor_access_days() and shared by both legs: rain when
-- rain_mm >= the rain_mm threshold or cond = 'storm'; wind when max(wind_kmh, gust_kmh) >= the wind_kmh threshold; heat when tmax >= the heat_c
-- threshold. Poor access is rain or wind; heat alone does not block access. Days are Africa/Tripoli dates (the daily job runs at 02:00 Tripoli).
-- Nothing is notified while the overlay is off. One notice per site and day (the title carries both, like expiry_radar_notify); a second run the
-- same day writes nothing. The link is the site page, which already shows the forecast. No table, no setting, no permission change.

-- 1. the shared read: the live sites whose cached forecast blocks access today or tomorrow (empty while the overlay is off)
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

-- 2. the daily notify: one in-app notice per entry holder, site and day
CREATE OR REPLACE FUNCTION weather_poor_access_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0; rows_n integer; v record; u record; v_title text; v_body text;
BEGIN
  -- In-DB proof: only the signed job context named weather_poor_access (app_begin HMAC) may run this; any other caller is refused.
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'weather_poor_access' THEN
    RAISE EXCEPTION 'weather_poor_access_notify: job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR v IN SELECT * FROM public.weather_poor_access_days(NULL) LOOP
    v_title := 'Poor site access: ' || v.site_code || ' — ' || to_char(v.day, 'YYYY-MM-DD');
    v_body := 'Forecast for ' || v.site_code || ' on ' || to_char(v.day, 'YYYY-MM-DD') || ' blocks access: ' || array_to_string(v.risks, ', ')
              || '. Check the forecast on the site page before sending a team.';
    FOR u IN SELECT h.user_id FROM public.dp_holders(v.region_id, 'entry') h LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
      SELECT u.user_id, 'in_app', 'weather_poor_access', v_title, v_body, '/sites/' || v.site_id::text, v.region_id, 'weather'
      WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'weather_poor_access' AND nt.title = v_title);
      GET DIAGNOSTICS rows_n = ROW_COUNT;
      n := n + rows_n;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- 3. dp_needs_action (0826 §3) is patched IN PLACE (the 1077 pattern) to add the 'weather' key: 1077 already patched it to add
--    'blockers' per candidate, and a wholesale redefinition here would drop them. Idempotent: skipped when the key is there; one hit of the
--    end anchor (the close of the 'sites' array) or the migration stops.
DO $$
DECLARE def text;
  anchor text := '''[]''::jsonb));';
  repl text := '''[]''::jsonb),
    ''weather'', coalesce((SELECT jsonb_agg(jsonb_build_object(
        ''site_id'', w.site_id, ''site_code'', w.site_code, ''day'', w.day, ''risks'', w.risks) ORDER BY w.site_code, w.day)
      FROM public.weather_poor_access_days(p_region) w), ''[]''::jsonb));';
BEGIN
  def := pg_get_functiondef('public.dp_needs_action(integer)'::regprocedure);
  IF position('weather_poor_access_days' IN def) = 0 THEN
    IF (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 THEN
      RAISE EXCEPTION 'dp_needs_action(): the end of the sites array is not where it was'; END IF;
    EXECUTE replace(def, anchor, repl);
  END IF;
END $$;

GRANT SELECT ON sites, site_weather TO pmis_definer;
GRANT SELECT, INSERT ON notifications TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['weather_poor_access_days(integer)', 'weather_poor_access_notify()', 'dp_needs_action(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- weather_poor_access_days(integer) is a helper: only weather_poor_access_notify and dp_needs_action (both pmis_definer) call it, so pmis_app has no EXECUTE on it.
    GRANT EXECUTE ON FUNCTION weather_poor_access_notify() TO pmis_app;
    GRANT EXECUTE ON FUNCTION dp_needs_action(integer) TO pmis_app;
  END IF;
END $$;
