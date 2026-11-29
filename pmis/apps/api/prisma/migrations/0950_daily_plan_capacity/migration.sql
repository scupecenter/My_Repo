-- 0950_daily_plan_capacity: capacity limits in the Daily Plan (R2-9). A soft limit: the plan shows when a region or a contractor has more sites in a day than the limit.
-- Mirror: db/sql/950_daily_plan_capacity.sql (kept identical to prisma/migrations/0950_daily_plan_capacity/migration.sql).
--
--   One guarded setting `daily_plan.capacity` = {max_sites_per_region, max_sites_per_contractor, regions}: the two defaults are a whole number 1 to 500 or null (no limit);
--   `regions` is an optional override per region id, {"<id>": {max_sites, max_sites_per_contractor}} (a key missing or null inherits the default). It changes only through
--   admin_set_daily_plan_capacity (System Admin or a delegate of admin.settings edit for all regions, reason, If-Match, audit daily_plan_capacity_update).
--   dp_capacity_settings_json() is the signed-in read door. dp_capacity_json(date, regions) returns, for each region the actor may open on the Daily Plan, the sites
--   planned that day, the limit, and the contractors that are over their limit. The limit never blocks an entry and never changes a row: it only informs.
--   Additive: no new table (the reset plan is unchanged), no permission, grant or default change beyond the three doors, nothing deleted.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('daily_plan.capacity', '{"version": 0, "max_sites_per_region": null, "max_sites_per_contractor": null, "regions": {}}'::jsonb,
        'R2-9 (migration 0950): Daily Plan capacity limits (sites per region and per contractor per day). Changed only through admin_set_daily_plan_capacity.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_dpc ON settings;
DROP TRIGGER IF EXISTS b_settings_dpc_update ON settings;
DROP TRIGGER IF EXISTS b_settings_dpc_delete ON settings;
CREATE TRIGGER b_settings_dpc BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'daily_plan.capacity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dpc_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'daily_plan.capacity' OR NEW.key = 'daily_plan.capacity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_dpc_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'daily_plan.capacity') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION dp_capacity_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version": 0, "max_sites_per_region": null, "max_sites_per_contractor": null, "regions": {}}'::jsonb
         || coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'daily_plan.capacity' AND jsonb_typeof(s.value) = 'object'), '{}'::jsonb)
$$;

-- GET /settings/daily-plan/capacity: every signed-in user.
CREATE OR REPLACE FUNCTION dp_capacity_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'daily plan capacity: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'daily_plan.capacity';
  RETURN public.dp_capacity_cfg()
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

-- PUT /settings/daily-plan/capacity. p_body = {max_sites_per_region, max_sites_per_contractor, regions} (closed); the reason apart; p_version = If-Match (NULL = *).
CREATE OR REPLACE FUNCTION admin_set_daily_plan_capacity(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; v jsonb; r jsonb; rk text; nregs jsonb := '{}'::jsonb; nv jsonb; res jsonb; one jsonb; f text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('daily_plan.capacity', '{"version": 0}'::jsonb, 'R2-9 (migration 0950): Daily Plan capacity limits.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'daily_plan.capacity' FOR UPDATE;
  cur := public.dp_capacity_cfg();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with max_sites_per_region, max_sites_per_contractor and regions.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('max_sites_per_region', 'max_sites_per_contractor', 'regions') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['max_sites_per_region', 'max_sites_per_contractor'] LOOP
    v := p_body -> k;
    IF NOT (p_body ? k) THEN errs := errs || public.reg_err_item('/' || k, 'required', 'A whole number from 1 to 500, or null for no limit.');
    ELSIF jsonb_typeof(v) <> 'null' AND (jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) OR (v #>> '{}')::numeric NOT BETWEEN 1 AND 500) THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number from 1 to 500, or null for no limit.');
    END IF;
  END LOOP;
  r := coalesce(p_body -> 'regions', '{}'::jsonb);
  IF jsonb_typeof(r) <> 'object' THEN
    errs := errs || public.reg_err_item('/regions', 'invalid', 'An object keyed by region id.');
  ELSE
    FOR rk IN SELECT jsonb_object_keys(r) LOOP
      one := r -> rk;
      IF rk !~ '^[1-9][0-9]{0,2}$' OR NOT EXISTS (SELECT 1 FROM public.regions g WHERE g.id = rk::integer) THEN
        errs := errs || public.reg_err_item('/regions/' || rk, 'unknown_region', 'Not a region id.'); CONTINUE;
      END IF;
      IF jsonb_typeof(one) <> 'object' THEN errs := errs || public.reg_err_item('/regions/' || rk, 'invalid', 'An object {max_sites, max_sites_per_contractor}.'); CONTINUE; END IF;
      FOR k IN SELECT jsonb_object_keys(one) LOOP
        IF k NOT IN ('max_sites', 'max_sites_per_contractor') THEN errs := errs || public.reg_err_item('/regions/' || rk || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH f IN ARRAY ARRAY['max_sites', 'max_sites_per_contractor'] LOOP
        v := one -> f;
        IF v IS NOT NULL AND jsonb_typeof(v) <> 'null' AND (jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric) OR (v #>> '{}')::numeric NOT BETWEEN 1 AND 500) THEN
          errs := errs || public.reg_err_item('/regions/' || rk || '/' || f, 'invalid', 'A whole number from 1 to 500, or null to use the default.');
        END IF;
      END LOOP;
      nregs := nregs || jsonb_build_object(rk, jsonb_build_object('max_sites', coalesce(one -> 'max_sites', 'null'::jsonb), 'max_sites_per_contractor', coalesce(one -> 'max_sites_per_contractor', 'null'::jsonb)));
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  nv := jsonb_build_object('max_sites_per_region', p_body -> 'max_sites_per_region', 'max_sites_per_contractor', p_body -> 'max_sites_per_contractor',
                           'regions', nregs, 'version', (cur ->> 'version')::integer + 1);
  UPDATE public.settings SET value = nv, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'daily_plan.capacity';
  res := public.dp_capacity_settings_json();
  PERFORM public.log_audit_write('daily_plan_capacity_update', 'setting', 'daily_plan.capacity', cur - 'version', nv - 'version', btrim(p_reason));
  RETURN res;
END $$;

-- GET /daily-plans/capacity?date=&region_id=: per region the actor may open (same rule as daily_plan_json), the sites of the day against the limit.
-- over_region = more sites than the region limit; contractors = [{contractor, sites, limit, over}] for the contractors with a limit that has them
-- over it. A blank contractor is not counted. No limit set = limit null and nothing over.
CREATE OR REPLACE FUNCTION dp_capacity_json(p_date date, p_regions integer[] DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := public.dp_capacity_cfg(); out jsonb := '[]'::jsonb; g record; rows jsonb; n integer; lim integer; clim integer; ov jsonb; cons jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'daily plan capacity: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_date IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/date', 'required', 'A date is required.'))); END IF;
  FOR g IN SELECT x.id FROM public.regions x
           WHERE public.app_region_check(x.id) AND (p_regions IS NULL OR x.id = ANY (p_regions)) AND public.dp_right(a, x.id, 'view')
           ORDER BY x.id LOOP
    rows := public.dp_rows(g.id, p_date);
    n := jsonb_array_length(rows);
    ov := coalesce(cfg -> 'regions' -> g.id::text, '{}'::jsonb);
    lim := coalesce(nullif(ov -> 'max_sites', 'null'::jsonb), cfg -> 'max_sites_per_region') #>> '{}';
    clim := coalesce(nullif(ov -> 'max_sites_per_contractor', 'null'::jsonb), cfg -> 'max_sites_per_contractor') #>> '{}';
    SELECT coalesce(jsonb_agg(jsonb_build_object('contractor', c.name, 'sites', c.n, 'limit', clim, 'over', true) ORDER BY c.name), '[]'::jsonb) INTO cons
    FROM (SELECT btrim(e -> 'values' ->> 'contractor') AS name, count(*)::integer AS n FROM jsonb_array_elements(rows) e
          WHERE btrim(coalesce(e -> 'values' ->> 'contractor', '')) <> '' GROUP BY 1) c
    WHERE clim IS NOT NULL AND c.n > clim;
    out := out || jsonb_build_object('region_id', g.id, 'plan_date', p_date, 'sites', n, 'limit', lim, 'over_region', lim IS NOT NULL AND n > lim,
                                     'contractor_limit', clim, 'contractors', cons);
  END LOOP;
  RETURN jsonb_build_object('date', p_date, 'plans', out);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dp_capacity_cfg()', 'dp_capacity_settings_json()', 'admin_set_daily_plan_capacity(jsonb,text,integer)', 'dp_capacity_json(date,integer[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['dp_capacity_settings_json()', 'admin_set_daily_plan_capacity(jsonb,text,integer)', 'dp_capacity_json(date,integer[])'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
