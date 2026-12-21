-- 9630 (PMO-10 export, 2026-12-11): the settings of the PMO export (site PDF package + bulk export). Additive: one setting, two functions; no table,
-- column, permission or stored row changes.
--
-- WHAT. The PMO export takes the same report data the reports show the caller and writes it as a package: one file per site (pdf, xlsx, docx or png)
-- and, for a bulk export, one such package per site in a zip. The setting `pmo_exports` holds the rules: the default format, the PDF orientation, the
-- rows one part of a site package may hold, the sites one bulk export may hold, whether a package opens with a cover, and whether the owner gets a
-- mail when a bulk export finishes. OFF by default nothing changes: the defaults below are the former code values (pdf, portrait, 1500 rows per part,
-- 50 sites per bulk export, cover on, no mail).
-- SETTING DOOR. Changes only through admin_save_pmo_export_settings (reason, version, audit), like imp_duplicate_policy (0432). The read
-- pmo_export_settings_json() returns the effective values with the version and can_edit.
-- PMO TYPE. The type of PMO is a setting of its own (PMO-13): it gates nothing here — every format and every setting below is available in every type.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo_exports', '{"default_format": "pdf", "pdf_orientation": "portrait", "site_row_cap": 1500, "bulk_max_sites": 50, "include_cover": true, "notify_on_done": false}'::jsonb,
        '9630: the PMO export (site PDF package + bulk export): the default format, the PDF orientation, the rows one part of a site package may hold, the sites one bulk export may hold, whether a package opens with a cover, and whether the owner gets a mail when a bulk export finishes.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION pmo_export_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo_exports';
  RETURN jsonb_build_object(
    'default_format', CASE WHEN s.value ->> 'default_format' IN ('pdf', 'xlsx', 'docx', 'png') THEN s.value ->> 'default_format' ELSE 'pdf' END,
    'pdf_orientation', CASE WHEN s.value ->> 'pdf_orientation' IN ('portrait', 'landscape') THEN s.value ->> 'pdf_orientation' ELSE 'portrait' END,
    'site_row_cap', CASE WHEN (s.value ->> 'site_row_cap') ~ '^[0-9]+$' AND (s.value ->> 'site_row_cap')::int BETWEEN 100 AND 5000 THEN (s.value ->> 'site_row_cap')::int ELSE 1500 END,
    'bulk_max_sites', CASE WHEN (s.value ->> 'bulk_max_sites') ~ '^[0-9]+$' AND (s.value ->> 'bulk_max_sites')::int BETWEEN 1 AND 200 THEN (s.value ->> 'bulk_max_sites')::int ELSE 50 END,
    'include_cover', CASE WHEN jsonb_typeof(s.value -> 'include_cover') = 'boolean' THEN (s.value ->> 'include_cover')::boolean ELSE true END,
    'notify_on_done', CASE WHEN jsonb_typeof(s.value -> 'notify_on_done') = 'boolean' THEN (s.value ->> 'notify_on_done')::boolean ELSE false END,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('pmo_exports'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_pmo_export_settings(p_default_format text, p_pdf_orientation text, p_site_row_cap integer, p_bulk_max_sites integer, p_include_cover boolean, p_notify_on_done boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; val jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_default_format IS NULL OR p_default_format NOT IN ('pdf', 'xlsx', 'docx', 'png') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_format', 'invalid', 'pdf, xlsx, docx or png.')));
  END IF;
  IF p_pdf_orientation IS NULL OR p_pdf_orientation NOT IN ('portrait', 'landscape') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/pdf_orientation', 'invalid', 'portrait or landscape.')));
  END IF;
  IF p_site_row_cap IS NULL OR p_site_row_cap < 100 OR p_site_row_cap > 5000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_row_cap', 'invalid', '100 to 5000.')));
  END IF;
  IF p_bulk_max_sites IS NULL OR p_bulk_max_sites < 1 OR p_bulk_max_sites > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/bulk_max_sites', 'invalid', '1 to 200.')));
  END IF;
  IF p_include_cover IS NULL OR p_notify_on_done IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/include_cover', 'invalid', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo_exports', '{"default_format": "pdf", "pdf_orientation": "portrait", "site_row_cap": 1500, "bulk_max_sites": 50, "include_cover": true, "notify_on_done": false}'::jsonb, '9630: the PMO export settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo_exports' FOR UPDATE;
  cur := public.pmo_export_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  val := jsonb_build_object('default_format', p_default_format, 'pdf_orientation', p_pdf_orientation, 'site_row_cap', p_site_row_cap,
    'bulk_max_sites', p_bulk_max_sites, 'include_cover', p_include_cover, 'notify_on_done', p_notify_on_done);
  IF cur -> 'default_format' = to_jsonb(p_default_format) AND cur -> 'pdf_orientation' = to_jsonb(p_pdf_orientation)
    AND (cur ->> 'site_row_cap')::int = p_site_row_cap AND (cur ->> 'bulk_max_sites')::int = p_bulk_max_sites
    AND (cur ->> 'include_cover')::boolean = p_include_cover AND (cur ->> 'notify_on_done')::boolean = p_notify_on_done THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  UPDATE public.settings SET value = val, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo_exports';
  res := public.pmo_export_settings_json();
  PERFORM public.log_audit_write('pmo_export_settings_update', 'setting', 'pmo_exports',
    jsonb_build_object('default_format', cur -> 'default_format', 'pdf_orientation', cur -> 'pdf_orientation', 'site_row_cap', cur -> 'site_row_cap',
      'bulk_max_sites', cur -> 'bulk_max_sites', 'include_cover', cur -> 'include_cover', 'notify_on_done', cur -> 'notify_on_done'),
    jsonb_build_object('default_format', res -> 'default_format', 'pdf_orientation', res -> 'pdf_orientation', 'site_row_cap', res -> 'site_row_cap',
      'bulk_max_sites', res -> 'bulk_max_sites', 'include_cover', res -> 'include_cover', 'notify_on_done', res -> 'notify_on_done'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_pmo_exports ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_exports_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_exports_delete ON settings;
CREATE TRIGGER b_settings_pmo_exports BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo_exports') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_exports_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo_exports' OR NEW.key = 'pmo_exports') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_exports_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo_exports') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_export_settings_json()', 'admin_save_pmo_export_settings(text, text, integer, integer, boolean, boolean, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
