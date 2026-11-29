-- 1057_time_cost_rates (contract 0.15.1062): hourly rates per role, and the labor cost of time entries per site as TOTALS only.
-- Mirror: apps/api/prisma/migrations/1057_time_cost_rates/migration.sql (kept byte-identical). Needs 0830 (time tracking).
--
-- Additive:
--   1. Setting finance.rates = {"rates": [{"role": "<roles.code>", "hourly": n, "active": true|false}]}, read by finance_rates_json() (System Admin or a delegate
--      of settings view) and written by admin_set_finance_rates() (settings edit, reason, If-Match, audit finance_rates_update). Up to 200 rows, one per role that
--      exists, hourly 0 to 1e6. A row is switched off with active = false, never deleted by the system. The currency is the one of finance.budgets.
--   2. time_cost_by_site(sites, from, to): hours x rate per site, totals only. No row carries a person, a task, a date or a note. A person is priced by the role of
--      their primary role assignment held now (else the first active assignment by role code); hours of a person without an active rate are returned as
--      unpriced_hours, never guessed. The caller needs the Invoices view (its regions bound the sites). Only finished entries count (minutes is set, is_active).
--   3. The one policy change: time_entries is under FORCE row level security and its policy lets a person read only their own rows. The totals function runs as
--      pmis_definer, so a second SELECT policy admits that role only (current_user). Every other reader (the app role, a person, an admin) still sees only the own rows,
--      and the existing functions of 0830 still filter by the actor themselves. Nothing else about time data is readable by anyone else.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('finance.rates', '{"rates": []}'::json, 'Hourly rate per role, to price time entries (1057). Changed in Settings, Finance hub.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION finance_rates_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; b jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_admin('settings', 'view') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'finance.rates';
  SELECT value::jsonb INTO b FROM public.settings WHERE key = 'finance.budgets';
  RETURN jsonb_build_object('rates', coalesce(s.value::jsonb -> 'rates', '[]'::jsonb), 'currency', coalesce(b ->> 'currency', 'LYD'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('finance.rates'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_finance_rates(p_rates jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; ln jsonb; i integer := 0; clean_rates jsonb := '[]'::jsonb; clean jsonb; seen text[] := ARRAY[]::text[]; rc text; hr numeric; k text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_rates IS NULL OR jsonb_typeof(p_rates) <> 'object' OR jsonb_typeof(p_rates -> 'rates') IS DISTINCT FROM 'array' OR jsonb_array_length(p_rates -> 'rates') > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rates', 'invalid', 'A list of up to 200 rows.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_rates) LOOP
    IF k <> 'rates' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || left(k, 40), 'unknown_key', 'Unknown key.'))); END IF;
  END LOOP;
  FOR ln IN SELECT * FROM jsonb_array_elements(p_rates -> 'rates') LOOP
    i := i + 1;
    IF jsonb_typeof(ln) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(ln) x WHERE x NOT IN ('role', 'hourly', 'active')) > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rates/' || i, 'invalid', 'A row takes role, hourly and active.')));
    END IF;
    rc := ln ->> 'role';
    IF rc IS NULL OR NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = rc) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rates/' || i || '/role', 'invalid', 'A role that exists.')));
    END IF;
    IF rc = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rates/' || i || '/role', 'duplicate', 'One row per role.')));
    END IF;
    seen := seen || rc;
    IF jsonb_typeof(ln -> 'hourly') IS DISTINCT FROM 'number' OR (ln ->> 'hourly')::numeric < 0 OR (ln ->> 'hourly')::numeric > 1000000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rates/' || i || '/hourly', 'out_of_range', 'A number from 0 to 1000000.')));
    END IF;
    IF ln ? 'active' AND jsonb_typeof(ln -> 'active') <> 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rates/' || i || '/active', 'invalid', 'true or false.')));
    END IF;
    hr := round((ln ->> 'hourly')::numeric, 2);
    clean_rates := clean_rates || jsonb_build_array(jsonb_build_object('role', rc, 'hourly', hr, 'active', coalesce((ln ->> 'active')::boolean, true)));
  END LOOP;
  clean := jsonb_build_object('rates', clean_rates);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('finance.rates', clean, 'Hourly rate per role (1057).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'finance.rates' FOR UPDATE;
  cur := public.finance_rates_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'rates') = clean_rates THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The rates are already these.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'finance.rates';
  res := public.finance_rates_json();
  PERFORM public.log_audit_write('finance_rates_update', 'setting', 'finance.rates',
    jsonb_build_object('rates', cur -> 'rates', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('rates', res -> 'rates', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_finance_rates ON settings;
DROP TRIGGER IF EXISTS b_settings_finance_rates_update ON settings;
DROP TRIGGER IF EXISTS b_settings_finance_rates_delete ON settings;
CREATE TRIGGER b_settings_finance_rates BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'finance.rates') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_finance_rates_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'finance.rates' OR NEW.key = 'finance.rates') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_finance_rates_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'finance.rates') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON roles, user_role_assignments, task_instances, time_entries TO pmis_definer;

-- the one policy change: the owner role of the totals function may read the rows (see the header)
DROP POLICY IF EXISTS rls_cost_totals ON time_entries;
CREATE POLICY rls_cost_totals ON time_entries FOR SELECT USING (current_user = 'pmis_definer');

CREATE OR REPLACE FUNCTION time_cost_by_site(p_sites uuid[], p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('invoices', 'view'::"PermissionAction");
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN RETURN '[]'::jsonb; END IF;
  IF p_sites IS NULL OR cardinality(p_sites) = 0 THEN RETURN '[]'::jsonb; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RETURN '[]'::jsonb; END IF;
  WITH rates AS (
    SELECT x.role AS role_code, x.hourly FROM public.settings s,
      jsonb_to_recordset(s.value::jsonb -> 'rates') AS x(role text, hourly numeric, active boolean)
    WHERE s.key = 'finance.rates' AND coalesce(x.active, true)),
  prole AS (
    SELECT DISTINCT ON (a.user_id) a.user_id, r.code AS role_code
    FROM public.user_role_assignments a JOIN public.roles r ON r.id = a.role_id
    WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
    ORDER BY a.user_id, a.is_primary DESC, r.code),
  e AS (
    SELECT t.site_id, te.minutes / 60.0 AS hours, rt.hourly
    FROM public.time_entries te
    JOIN public.task_instances t ON t.id = te.task_id
    LEFT JOIN prole p ON p.user_id = te.user_id
    LEFT JOIN rates rt ON rt.role_code = p.role_code
    WHERE te.is_active AND te.minutes IS NOT NULL AND te.work_date BETWEEN p_from AND p_to
      AND t.site_id = ANY (p_sites) AND (regs IS NULL OR t.region_id = ANY (regs)))
  SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', g.site_id, 'hours', round(g.h, 2), 'cost', round(g.c, 2), 'unpriced_hours', round(g.u, 2)) ORDER BY g.site_id), '[]'::jsonb)
    INTO res
  FROM (SELECT site_id, sum(hours) AS h, coalesce(sum(hours * hourly), 0) AS c, coalesce(sum(hours) FILTER (WHERE hourly IS NULL), 0) AS u FROM e GROUP BY site_id) g;
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['finance_rates_json()', 'admin_set_finance_rates(jsonb,text,integer)', 'time_cost_by_site(uuid[],date,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION finance_rates_json(), admin_set_finance_rates(jsonb, text, integer), time_cost_by_site(uuid[], date, date) TO pmis_app;
  END IF;
END $$;
