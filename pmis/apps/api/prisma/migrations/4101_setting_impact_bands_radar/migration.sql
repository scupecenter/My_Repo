-- 4101: Affected-preview for the dashboard health bands and the expiry radar (SL-7, same pattern as contractors.performance). Mirror: apps/api/prisma/migrations/4101_setting_impact_bands_radar/migration.sql (byte-identical).
--
-- Additive and read-only: no table, no setting, no write path. Both functions need the right of the save (calc_require_admin 'admin.settings' edit), so no right is widened.
--   1. preview_health_bands(green, amber): the latest weekly snapshot of the health index (global and per region), coloured by the saved bands and by the proposed bands. The live score is
--      not recomputed here; the preview says which snapshot date it used.
--   2. preview_expiry_radar(body): per register and date field of the screen, how many approved current records (or active warehouse items) sit inside the notice window today
--      (from overdue_days before to the longest lead time after), with the saved entry and with the proposed entry, and how many would newly enter or leave the window.
CREATE OR REPLACE FUNCTION preview_health_bands(p_green integer, p_amber integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; g0 integer; a0 integer; d date; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_green IS NULL OR p_amber IS NULL OR p_green < 1 OR p_green > 100 OR p_amber < 0 OR p_amber > 99 OR p_green <= p_amber THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/green', 'out_of_range', 'Green above amber; whole numbers.')));
  END IF;
  cur := public.health_bands_json();
  g0 := (cur ->> 'green')::integer; a0 := (cur ->> 'amber')::integer;
  SELECT max(s.snapshot_date) INTO d FROM public.progress_snapshots s WHERE s.health_index IS NOT NULL;
  WITH x AS (
    SELECT s.region_id, s.is_global, s.health_index AS score,
           CASE WHEN s.health_index >= g0 THEN 'green' WHEN s.health_index >= a0 THEN 'amber' ELSE 'red' END AS b0,
           CASE WHEN s.health_index >= p_green THEN 'green' WHEN s.health_index >= p_amber THEN 'amber' ELSE 'red' END AS b1
    FROM public.progress_snapshots s WHERE s.snapshot_date = d AND s.health_index IS NOT NULL AND (s.is_global OR s.region_id IS NOT NULL)
  )
  SELECT jsonb_build_object(
    'key', 'dashboard.health_bands',
    'current', jsonb_build_object('green', g0, 'amber', a0),
    'proposed', jsonb_build_object('green', p_green, 'amber', p_amber),
    'snapshot_date', d,
    'global', (SELECT jsonb_build_object('score', x.score, 'from', x.b0, 'to', x.b1) FROM x WHERE x.is_global LIMIT 1),
    'regions', count(*) FILTER (WHERE NOT x.is_global),
    'now', jsonb_build_object('green', count(*) FILTER (WHERE NOT x.is_global AND x.b0 = 'green'), 'amber', count(*) FILTER (WHERE NOT x.is_global AND x.b0 = 'amber'), 'red', count(*) FILTER (WHERE NOT x.is_global AND x.b0 = 'red')),
    'after', jsonb_build_object('green', count(*) FILTER (WHERE NOT x.is_global AND x.b1 = 'green'), 'amber', count(*) FILTER (WHERE NOT x.is_global AND x.b1 = 'amber'), 'red', count(*) FILTER (WHERE NOT x.is_global AND x.b1 = 'red')),
    'changed', count(*) FILTER (WHERE NOT x.is_global AND x.b0 <> x.b1),
    'samples', (SELECT coalesce(jsonb_agg(jsonb_build_object('region_id', y.region_id, 'name_en', rg.name_en, 'name_ar', rg.name_ar, 'score', y.score, 'from', y.b0, 'to', y.b1) ORDER BY y.region_id), '[]'::jsonb)
                FROM (SELECT * FROM x WHERE NOT x.is_global AND x.b0 <> x.b1 ORDER BY x.region_id LIMIT 10) y LEFT JOIN public.regions rg ON rg.id = y.region_id))
  INTO res FROM x;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION preview_expiry_radar(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; d date := public.cal_today(); on0 boolean; on1 boolean; res jsonb; r record; o record; items jsonb := '[]'::jsonb; n0 integer; n1 integer; nw integer; lv integer; tot0 integer := 0; tot1 integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' OR jsonb_typeof(p_body -> 'registers') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'registers') > 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/registers', 'invalid', 'A list of at most 40 registers.')));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  on0 := coalesce(jsonb_typeof(cfg) = 'object' AND coalesce((cfg ->> 'enabled')::boolean, true), false);
  on1 := coalesce((p_body ->> 'enabled')::boolean, true);
  -- one row per register and date field, from the proposed list and from the saved entries
  FOR r IN
    WITH prop AS (
      SELECT x ->> 'register_key' AS rk, x ->> 'field' AS fld, x AS v FROM jsonb_array_elements(p_body -> 'registers') x
       WHERE jsonb_typeof(x) = 'object' AND coalesce(x ->> 'register_key', '') ~ '^[a-z][a-z0-9_]{0,60}$' AND coalesce(x ->> 'field', '') ~ '^[a-z][a-z0-9_]{0,40}$'
    ), cur AS (
      SELECT split_part(e.key, '#', 1) AS rk, e.value ->> 'field' AS fld, e.value AS v
        FROM jsonb_each(CASE WHEN jsonb_typeof(cfg -> 'registers') = 'object' THEN cfg -> 'registers' ELSE '{}'::jsonb END) e
       WHERE jsonb_typeof(e.value) = 'object' AND coalesce(e.value ->> 'field', '') ~ '^[a-z][a-z0-9_]{0,40}$'
    ), keys AS (SELECT rk, fld FROM prop UNION SELECT rk, fld FROM cur)
    SELECT k.rk, k.fld, (SELECT c.v FROM cur c WHERE c.rk = k.rk AND c.fld = k.fld LIMIT 1) AS v0, (SELECT p.v FROM prop p WHERE p.rk = k.rk AND p.fld = k.fld LIMIT 1) AS v1
      FROM keys k ORDER BY k.rk, k.fld LIMIT 80
  LOOP
    -- window of an entry: [today - overdue_days, today + longest lead]; an off entry, an off radar or a missing entry has none
    SELECT CASE WHEN v IS NULL OR NOT on0 OR (jsonb_typeof(v -> 'enabled') = 'boolean' AND (v ->> 'enabled')::boolean IS FALSE) THEN NULL
                ELSE (SELECT max(x::integer) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v -> 'lead_days') = 'array' THEN v -> 'lead_days' ELSE '[]'::jsonb END) x WHERE x ~ '^[0-9]{1,3}$') END AS ld,
           CASE WHEN v ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (v ->> 'overdue_days')::integer ELSE 0 END AS ovr
      INTO o FROM (SELECT r.v0 AS v) q;
    lv := o.ld;
    SELECT CASE WHEN r.rk = 'warehouse' THEN
        (SELECT count(*) FROM public.warehouse_items i WHERE lv IS NOT NULL AND r.fld = 'expiry_date' AND i.is_active AND i.expiry_date BETWEEN d AND d + lv)
      ELSE (SELECT count(*) FROM public.register_records g WHERE lv IS NOT NULL AND g.register_key = r.rk AND g.is_current AND g.state = 'approved' AND (g.data ->> r.fld) ~ '^\d{4}-\d{2}-\d{2}$'
              AND (g.data ->> r.fld)::date BETWEEN d - o.ovr AND d + lv) END INTO n0;
    SELECT CASE WHEN r.v1 IS NULL OR NOT on1 OR (jsonb_typeof(r.v1 -> 'enabled') = 'boolean' AND (r.v1 ->> 'enabled')::boolean IS FALSE) THEN NULL
                ELSE (SELECT max(x::integer) FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.v1 -> 'lead_days') = 'array' THEN r.v1 -> 'lead_days' ELSE '[]'::jsonb END) x WHERE x ~ '^[0-9]{1,3}$') END AS ld,
           CASE WHEN r.v1 ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (r.v1 ->> 'overdue_days')::integer ELSE 0 END AS ovr
      INTO o FROM (SELECT 1) q;
    SELECT CASE WHEN r.rk = 'warehouse' THEN
        (SELECT count(*) FROM public.warehouse_items i WHERE o.ld IS NOT NULL AND r.fld = 'expiry_date' AND i.is_active AND i.expiry_date BETWEEN d AND d + o.ld)
      ELSE (SELECT count(*) FROM public.register_records g WHERE o.ld IS NOT NULL AND g.register_key = r.rk AND g.is_current AND g.state = 'approved' AND (g.data ->> r.fld) ~ '^\d{4}-\d{2}-\d{2}$'
              AND (g.data ->> r.fld)::date BETWEEN d - o.ovr AND d + o.ld) END INTO n1;
    -- records that enter the window with the proposed entry (inside the new window, outside the saved one)
    SELECT CASE WHEN r.rk = 'warehouse' THEN
        (SELECT count(*) FROM public.warehouse_items i WHERE o.ld IS NOT NULL AND r.fld = 'expiry_date' AND i.is_active AND i.expiry_date BETWEEN d AND d + o.ld AND NOT (lv IS NOT NULL AND i.expiry_date BETWEEN d AND d + lv))
      ELSE (SELECT count(*) FROM public.register_records g WHERE o.ld IS NOT NULL AND g.register_key = r.rk AND g.is_current AND g.state = 'approved' AND (g.data ->> r.fld) ~ '^\d{4}-\d{2}-\d{2}$'
              AND (g.data ->> r.fld)::date BETWEEN d - o.ovr AND d + o.ld
              AND NOT (lv IS NOT NULL AND (g.data ->> r.fld)::date BETWEEN d - (CASE WHEN r.v0 ->> 'overdue_days' ~ '^[0-9]{1,3}$' THEN (r.v0 ->> 'overdue_days')::integer ELSE 0 END) AND d + lv)) END INTO nw;
    tot0 := tot0 + coalesce(n0, 0); tot1 := tot1 + coalesce(n1, 0);
    items := items || jsonb_build_object('register_key', r.rk, 'field', r.fld, 'saved', r.v0 IS NOT NULL, 'proposed', r.v1 IS NOT NULL, 'now', coalesce(n0, 0), 'after', coalesce(n1, 0), 'newly', coalesce(nw, 0), 'left', greatest(coalesce(n0, 0) - (coalesce(n1, 0) - coalesce(nw, 0)), 0));
  END LOOP;
  res := jsonb_build_object('key', 'expiry.radar', 'enabled_now', on0, 'enabled_after', on1, 'now', tot0, 'after', tot1, 'items', items);
  RETURN res;
END $$;

DO $$
BEGIN
  ALTER FUNCTION preview_health_bands(integer, integer) OWNER TO pmis_definer;
  ALTER FUNCTION preview_expiry_radar(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION preview_health_bands(integer, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION preview_expiry_radar(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION preview_health_bands(integer, integer) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION preview_expiry_radar(jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION preview_health_bands(integer, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION preview_expiry_radar(jsonb) TO pmis_app;
  END IF;
END $$;
