<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1848_report_settings/migration.sql
-- 1848: Report Center settings (step 5, contract 0.15.603). Additive: one settings key and two functions. No new table.
-- Mirror: db/sql/1848_report_settings.sql (kept byte-identical).
========
-- 9424: Report Center settings (step 5, contract 0.15.603). Additive: one settings key and two functions. No new table.
-- Mirror: apps/api/prisma/migrations/9424_report_settings/migration.sql (kept byte-identical).
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9424_report_settings/migration.sql
--
-- The short Settings > Reports screen. One setting `reports.config` (default = today's behaviour, so nothing changes until a System Admin edits it):
--   * logo (bool): show the workspace logo (Settings > Identity, 0243) in the report header and the PDF. OFF by default. No new upload.
--   * header_en / header_ar: a line under the product name in the header (up to 120 characters each).
--   * formats: {"<role code>": ["csv","pdf","email"]}. A role that is listed may use only the formats named. A role not listed keeps all
--     formats. It narrows only: it never gives anyone a report they cannot read (reads stay behind the register grants).
--   * row_limit: 100 to 5000 rows for a run (default 5000, the current cap).
--   * hidden: report keys taken out of the library (hide, never delete). Validated against the catalogue by the API.
--   * retention_days: 30 to 3650 (default 365). The delivery log shows only the last retention_days; older rows stay in the table.
-- report_delivery_list is replaced to apply retention_days.
-- Changed only through admin_set_reports_config (System Admin or an all-regions delegate of `settings` edit, a reason, If-Match), audited as
-- reports_config_update with before and after.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.config', '{"logo": false, "header_en": "", "header_ar": "", "formats": {}, "row_limit": 5000, "hidden": [], "retention_days": 365}'::jsonb,
<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1848_report_settings/migration.sql
        'Report Center (1848): logo and header, formats per role, row limit, hidden reports, delivery log retention. Changed in Settings > Reports.', now())
========
        'Report Center (9424): logo and header, formats per role, row limit, hidden reports, delivery log retention. Changed in Settings > Reports.', now())
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9424_report_settings/migration.sql
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION reports_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.config';
  v := '{"logo": false, "header_en": "", "header_ar": "", "formats": {}, "row_limit": 5000, "hidden": [], "retention_days": 365}'::jsonb
       || CASE WHEN jsonb_typeof(s.value) = 'object' THEN s.value ELSE '{}'::jsonb END;
  RETURN jsonb_build_object('config', v, 'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('reports.config'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_config(p_config jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; clean jsonb; k text; val jsonb; f text; n integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config', 'invalid', 'An object.')));
  END IF;
  IF jsonb_typeof(p_config -> 'logo') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/logo', 'invalid', 'true or false.')));
  END IF;
  FOREACH k IN ARRAY ARRAY['header_en', 'header_ar'] LOOP
    IF jsonb_typeof(p_config -> k) IS DISTINCT FROM 'string' OR char_length(p_config ->> k) > 120 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/' || k, 'invalid', 'Text of up to 120 characters.')));
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'row_limit') IS DISTINCT FROM 'number' OR (p_config ->> 'row_limit') !~ '^[0-9]{1,4}$' OR (p_config ->> 'row_limit')::integer NOT BETWEEN 100 AND 5000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/row_limit', 'out_of_range', 'A whole number from 100 to 5000.')));
  END IF;
  IF jsonb_typeof(p_config -> 'retention_days') IS DISTINCT FROM 'number' OR (p_config ->> 'retention_days') !~ '^[0-9]{1,4}$' OR (p_config ->> 'retention_days')::integer NOT BETWEEN 30 AND 3650 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/retention_days', 'out_of_range', 'A whole number from 30 to 3650.')));
  END IF;
  IF jsonb_typeof(p_config -> 'hidden') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config -> 'hidden') > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_config -> 'hidden') h WHERE jsonb_typeof(h) <> 'string' OR (h #>> '{}') !~ '^[a-z][a-z0-9_]{0,59}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/hidden', 'invalid', 'A list of up to 50 report keys.')));
  END IF;
  IF jsonb_typeof(p_config -> 'formats') IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/formats', 'invalid', 'An object of role code to formats.')));
  END IF;
  FOR k, val IN SELECT x.key, x.value FROM jsonb_each(p_config -> 'formats') x LOOP
    IF NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = k) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/formats/' || left(k, 40), 'unknown_role', 'Not a role.')));
    END IF;
    IF jsonb_typeof(val) <> 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(val) e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') NOT IN ('csv', 'pdf', 'email')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config/formats/' || left(k, 40), 'invalid', 'A list of csv, pdf and email.')));
    END IF;
  END LOOP;
  clean := jsonb_build_object('logo', p_config -> 'logo', 'header_en', btrim(p_config ->> 'header_en'), 'header_ar', btrim(p_config ->> 'header_ar'),
    'formats', p_config -> 'formats', 'row_limit', (p_config ->> 'row_limit')::integer, 'hidden', (SELECT coalesce(jsonb_agg(DISTINCT h), '[]'::jsonb) FROM jsonb_array_elements(p_config -> 'hidden') h),
    'retention_days', (p_config ->> 'retention_days')::integer);
  INSERT INTO public.settings (key, value, description, updated_at)
<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1848_report_settings/migration.sql
  VALUES ('reports.config', '{}'::jsonb, 'Report Center (1848).', now()) ON CONFLICT (key) DO NOTHING;
========
  VALUES ('reports.config', '{}'::jsonb, 'Report Center (9424).', now()) ON CONFLICT (key) DO NOTHING;
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9424_report_settings/migration.sql
  PERFORM 1 FROM public.settings WHERE key = 'reports.config' FOR UPDATE;
  cur := public.reports_config_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'config') = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The settings are already these.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.config';
  res := public.reports_config_json();
  PERFORM public.log_audit_write('reports_config_update', 'setting', 'reports.config',
    jsonb_build_object('config', cur -> 'config', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('config', res -> 'config', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

-- The delivery log shows only the last retention_days (Settings > Reports, default 365). Older rows stay in the table; nothing is deleted.
CREATE OR REPLACE FUNCTION report_delivery_list(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); adm boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL;
  RETURN coalesce((
    SELECT jsonb_agg(j ORDER BY (j ->> 'created_at') DESC) FROM (
      SELECT jsonb_build_object('id', d.id, 'report_key', d.report_key, 'params', d.params, 'as_of', d.as_of, 'row_count', d.row_count, 'note', d.note,
        'created_by', d.created_by, 'created_by_name', cu.display_name, 'created_at', d.created_at,
        'recipients', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', rr.user_id, 'name', ru.display_name, 'status', rr.status, 'error', rr.error) ORDER BY ru.display_name)
          FROM public.report_delivery_recipients rr JOIN public.users ru ON ru.id = rr.user_id WHERE rr.delivery_id = d.id), '[]'::jsonb)) AS j
      FROM public.report_deliveries d JOIN public.users cu ON cu.id = d.created_by
      WHERE (adm OR d.created_by = a) AND d.created_at > now() - make_interval(days => coalesce((SELECT (value ->> 'retention_days')::integer FROM public.settings WHERE key = 'reports.config'), 365)) ORDER BY d.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q), '[]'::jsonb);
END $$;

DROP TRIGGER IF EXISTS b_settings_reports_config ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_config_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_config_delete ON settings;
CREATE TRIGGER b_settings_reports_config BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_config_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.config' OR NEW.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_config_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reports_config_json()', 'admin_set_reports_config(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_config_json(), admin_set_reports_config(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
