-- 99975 (DIRECT-ACT-48, report PDF/Excel export with system templates): the PDF engine becomes a
-- direct-activation setting. Additive: three fields on the existing pmo_exports setting (9630),
-- the same two doors redefined, the settings-registry row (9959) updated. No table, column,
-- permission or parallel engine.
--
-- WHAT. Excel export already runs on the one internal spreadsheet engine with a hidden template
-- identity and structure protection, and report templates already publish/archive/default/
-- instantiate from the screen. The remaining gap was the PDF engine: it read the server
-- environment (PDF_CHROMIUM_PATH, PDF_CHROMIUM_NO_SANDBOX) and told an admin to install Chromium
-- by hand. Now the admin activates, deactivates, tests and clears the engine from
-- Settings > PMO export: pdf_engine_enabled (default on, so nothing changes until an admin acts),
-- pdf_chromium_path (default null = the usual server paths are auto-detected; an admin-entered
-- standard Chromium location wins, any other path is refused, an empty value clears it) and pdf_no_sandbox (default off; only an explicit
-- admin switch turns the Chromium sandbox off). No server environment and no code after entry.
-- DOORS. pmo_export_settings_json() returns the effective values to a signed-in caller;
-- pdf_engine_cfg() is the no-session reader of the three engine fields only, so every PDF
-- consumer (the PMO export, the executive weekly pack and the public health check) reads the
-- same central activation; the health door answers one word and never returns the path.
-- admin_save_pmo_export_settings
-- keeps its reason/version/audit contract, the three new arguments default to NULL = keep the
-- current value, so an older caller saving the six original fields never resets the engine.
-- The number 99975 sorts after 9630/9959 and before 9998 (definer doors) in lexicographic order.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo_exports', '{"default_format": "pdf", "pdf_orientation": "portrait", "site_row_cap": 1500, "bulk_max_sites": 50, "include_cover": true, "notify_on_done": false, "pdf_engine_enabled": true, "pdf_chromium_path": null, "pdf_no_sandbox": false}'::jsonb,
        '9630/99975: the PMO export (site PDF package + bulk export): the default format, the PDF orientation, the rows one part of a site package may hold, the sites one bulk export may hold, whether a package opens with a cover, whether the owner gets a mail when a bulk export finishes, and the PDF engine activation (enabled, admin-entered Chromium path, sandbox switch).', now())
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
    'pdf_engine_enabled', CASE WHEN jsonb_typeof(s.value -> 'pdf_engine_enabled') = 'boolean' THEN (s.value ->> 'pdf_engine_enabled')::boolean ELSE true END,
    'pdf_chromium_path', CASE WHEN (s.value ->> 'pdf_chromium_path') ~ '^/(usr/bin|usr/local/bin|snap/bin|opt/google/chrome|opt/chrome|opt/chromium)/(chromium|chromium-browser|google-chrome|google-chrome-stable|chrome|chrome-headless-shell|headless_shell)$' AND (s.value ->> 'pdf_chromium_path') NOT LIKE '%..%' THEN s.value ->> 'pdf_chromium_path' ELSE NULL END,
    'pdf_no_sandbox', CASE WHEN jsonb_typeof(s.value -> 'pdf_no_sandbox') = 'boolean' THEN (s.value ->> 'pdf_no_sandbox')::boolean ELSE false END,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('pmo_exports'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION pdf_engine_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.settings WHERE key = 'pmo_exports';
  RETURN jsonb_build_object(
    'pdf_engine_enabled', CASE WHEN jsonb_typeof(s.value -> 'pdf_engine_enabled') = 'boolean' THEN (s.value ->> 'pdf_engine_enabled')::boolean ELSE true END,
    'pdf_chromium_path', CASE WHEN (s.value ->> 'pdf_chromium_path') ~ '^/(usr/bin|usr/local/bin|snap/bin|opt/google/chrome|opt/chrome|opt/chromium)/(chromium|chromium-browser|google-chrome|google-chrome-stable|chrome|chrome-headless-shell|headless_shell)$' AND (s.value ->> 'pdf_chromium_path') NOT LIKE '%..%' THEN s.value ->> 'pdf_chromium_path' ELSE NULL END,
    'pdf_no_sandbox', CASE WHEN jsonb_typeof(s.value -> 'pdf_no_sandbox') = 'boolean' THEN (s.value ->> 'pdf_no_sandbox')::boolean ELSE false END);
END $$;

DROP FUNCTION IF EXISTS admin_save_pmo_export_settings(text, text, integer, integer, boolean, boolean, text, integer);
CREATE OR REPLACE FUNCTION admin_save_pmo_export_settings(p_default_format text, p_pdf_orientation text, p_site_row_cap integer, p_bulk_max_sites integer, p_include_cover boolean, p_notify_on_done boolean, p_reason text, p_version integer DEFAULT NULL, p_pdf_engine_enabled boolean DEFAULT NULL, p_pdf_chromium_path text DEFAULT NULL, p_pdf_no_sandbox boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; val jsonb; v_enabled boolean; v_path text; v_no_sandbox boolean;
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
  IF p_pdf_chromium_path IS NOT NULL AND btrim(p_pdf_chromium_path) <> ''
     AND (length(btrim(p_pdf_chromium_path)) > 300 OR btrim(p_pdf_chromium_path) !~ '^/(usr/bin|usr/local/bin|snap/bin|opt/google/chrome|opt/chrome|opt/chromium)/(chromium|chromium-browser|google-chrome|google-chrome-stable|chrome|chrome-headless-shell|headless_shell)$' OR btrim(p_pdf_chromium_path) LIKE '%..%') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/pdf_chromium_path', 'invalid', 'A standard Chromium location on the server (for example /opt/google/chrome/chrome), or empty to auto-detect.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo_exports', '{"default_format": "pdf", "pdf_orientation": "portrait", "site_row_cap": 1500, "bulk_max_sites": 50, "include_cover": true, "notify_on_done": false, "pdf_engine_enabled": true, "pdf_chromium_path": null, "pdf_no_sandbox": false}'::jsonb, '9630/99975: the PMO export settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo_exports' FOR UPDATE;
  cur := public.pmo_export_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  v_enabled := COALESCE(p_pdf_engine_enabled, (cur ->> 'pdf_engine_enabled')::boolean);
  v_path := CASE WHEN p_pdf_chromium_path IS NULL THEN cur ->> 'pdf_chromium_path'
                 WHEN btrim(p_pdf_chromium_path) = '' THEN NULL
                 ELSE btrim(p_pdf_chromium_path) END;
  v_no_sandbox := COALESCE(p_pdf_no_sandbox, (cur ->> 'pdf_no_sandbox')::boolean);
  val := jsonb_build_object('default_format', p_default_format, 'pdf_orientation', p_pdf_orientation, 'site_row_cap', p_site_row_cap,
    'bulk_max_sites', p_bulk_max_sites, 'include_cover', p_include_cover, 'notify_on_done', p_notify_on_done,
    'pdf_engine_enabled', v_enabled, 'pdf_chromium_path', v_path, 'pdf_no_sandbox', v_no_sandbox);
  IF cur -> 'default_format' = to_jsonb(p_default_format) AND cur -> 'pdf_orientation' = to_jsonb(p_pdf_orientation)
    AND (cur ->> 'site_row_cap')::int = p_site_row_cap AND (cur ->> 'bulk_max_sites')::int = p_bulk_max_sites
    AND (cur ->> 'include_cover')::boolean = p_include_cover AND (cur ->> 'notify_on_done')::boolean = p_notify_on_done
    AND (cur ->> 'pdf_engine_enabled')::boolean = v_enabled AND (cur ->> 'pdf_chromium_path') IS NOT DISTINCT FROM v_path
    AND (cur ->> 'pdf_no_sandbox')::boolean = v_no_sandbox THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  UPDATE public.settings SET value = val, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo_exports';
  res := public.pmo_export_settings_json();
  PERFORM public.log_audit_write('pmo_export_settings_update', 'setting', 'pmo_exports',
    jsonb_build_object('default_format', cur -> 'default_format', 'pdf_orientation', cur -> 'pdf_orientation', 'site_row_cap', cur -> 'site_row_cap',
      'bulk_max_sites', cur -> 'bulk_max_sites', 'include_cover', cur -> 'include_cover', 'notify_on_done', cur -> 'notify_on_done',
      'pdf_engine_enabled', cur -> 'pdf_engine_enabled', 'pdf_chromium_path', cur -> 'pdf_chromium_path', 'pdf_no_sandbox', cur -> 'pdf_no_sandbox'),
    jsonb_build_object('default_format', res -> 'default_format', 'pdf_orientation', res -> 'pdf_orientation', 'site_row_cap', res -> 'site_row_cap',
      'bulk_max_sites', res -> 'bulk_max_sites', 'include_cover', res -> 'include_cover', 'notify_on_done', res -> 'notify_on_done',
      'pdf_engine_enabled', res -> 'pdf_engine_enabled', 'pdf_chromium_path', res -> 'pdf_chromium_path', 'pdf_no_sandbox', res -> 'pdf_no_sandbox'), btrim(p_reason));
  RETURN res;
END $$;

UPDATE public.settings_registry
SET default_value = '{"default_format": "pdf", "pdf_orientation": "portrait", "site_row_cap": 1500, "bulk_max_sites": 50, "include_cover": true, "notify_on_done": false, "pdf_engine_enabled": true, "pdf_chromium_path": null, "pdf_no_sandbox": false}'::jsonb,
    validation = '{"required_keys":["default_format","pdf_orientation","site_row_cap","bulk_max_sites","include_cover","notify_on_done","pdf_engine_enabled","pdf_chromium_path","pdf_no_sandbox"]}'::jsonb,
    description = 'The PMO export rules (migrations 9630/99975): default format, PDF orientation, per-site row cap, bulk site limit, cover page, mail on bulk completion, and the PDF engine activation (enabled, admin-entered Chromium path, sandbox switch; test and clear from the same screen).',
    updated_at = now()
WHERE key = 'pmo_exports';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_pmo_exports_pdf_activation', 'workflow', NULL,
        jsonb_build_object('migration', 99975, 'registered', 1),
        'The pmo_exports setting gains the PDF engine activation fields (migration 99975, DIRECT-ACT-48).');

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_export_settings_json()', 'pdf_engine_cfg()', 'admin_save_pmo_export_settings(text, text, integer, integer, boolean, boolean, text, integer, boolean, text, boolean)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
