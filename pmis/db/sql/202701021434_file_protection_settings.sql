-- 202701021434_file_protection_settings (file protection items 6-7, Ahmed 2026-12-16): the complete Settings of file
-- sanitising (EXIF/GPS strip + image re-encode, PDF/OOXML/SVG CDR, isolated processing with resource limits)
-- and of quarantine/marketplace/identity protection (retention, scan and encryption switches). Mirror:
-- db/sql/202701021434_file_protection_settings.sql (kept byte-identical to the prisma migration).
--
-- Stored as two jsonb objects in public.settings (files.sanitize, files.quarantine) plus a version key, read
-- merged over the safest defaults below (the same defaults as file-sanitize.ts FILE_SANITIZE_DEFAULTS), so an
-- install that never opens the door is protected from the first upload. The door is admin.settings, a reason
-- and If-Match are required, every save is audited, unknown keys and out-of-range values are refused.
-- Enforcement lives in the API (documents/file-sanitize.ts worker, integrations/inbound quarantine,
-- settings/marketplace release scan, settings identity assets); this migration is the settings store only.
-- No new table, role, permission key or grant on existing objects.

CREATE OR REPLACE FUNCTION public.file_protection_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'sanitize', jsonb_build_object(
      'strip_image_metadata', true, 'image_reencode', true, 'image_quality', 90,
      'image_max_pixels', 100000000, 'keep_icc_profile', false, 'heic_policy', 'scrub_gps',
      'pdf_cdr', true, 'pdf_remove_external_links', true, 'pdf_object_stream_policy', 'reject_if_dangerous',
      'ooxml_cdr', true, 'ooxml_remove_external_rels', true, 'ooxml_remove_doc_props', true,
      'svg_strip_metadata', true, 'worker_isolation', true, 'worker_timeout_ms', 30000,
      'worker_memory_mb', 512, 'max_concurrent', 2, 'max_input_mb', 256,
      'zip_max_entries', 5000, 'zip_max_uncompressed_mb', 512, 'zip_max_ratio', 100,
      'on_sanitize_failure', 'reject', 'keep_geo_in_db', true),
    'quarantine', jsonb_build_object(
      'inbound_encrypt_at_rest', true, 'inbound_scan_on_receive', true,
      'inbound_scan_failure', 'hold_unscanned', 'quarantine_retention_days', 30,
      'quarantine_key_rotation_days', 365, 'identity_scan_required', true,
      'identity_strip_metadata', true, 'marketplace_require_package_scan', true,
      'marketplace_max_package_mb', 512, 'marketplace_scan_failure', 'scan_pending'))
$$;

CREATE OR REPLACE FUNCTION public.file_protection_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'sanitize', (public.file_protection_defaults() -> 'sanitize')
      || coalesce(public.calc_setting('files.sanitize', '{}'::jsonb), '{}'::jsonb),
    'quarantine', (public.file_protection_defaults() -> 'quarantine')
      || coalesce(public.calc_setting('files.quarantine', '{}'::jsonb), '{}'::jsonb),
    'version', coalesce((public.calc_setting('files.protection_version', '1'::jsonb) #>> '{}')::integer, 1))
$$;

-- One spec row per key: section, key, kind (boolean|integer|enum), min, max, enum values.
CREATE OR REPLACE FUNCTION public.file_protection_key_spec() RETURNS TABLE (section text, key text, kind text, lo numeric, hi numeric, vals text[])
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES
    ('sanitize','strip_image_metadata','boolean',NULL,NULL,NULL),
    ('sanitize','image_reencode','boolean',NULL,NULL,NULL),
    ('sanitize','image_quality','integer',40,100,NULL),
    ('sanitize','image_max_pixels','integer',1000000,400000000,NULL),
    ('sanitize','keep_icc_profile','boolean',NULL,NULL,NULL),
    ('sanitize','heic_policy','enum',NULL,NULL,ARRAY['scrub_gps','reject','keep']),
    ('sanitize','pdf_cdr','boolean',NULL,NULL,NULL),
    ('sanitize','pdf_remove_external_links','boolean',NULL,NULL,NULL),
    ('sanitize','pdf_object_stream_policy','enum',NULL,NULL,ARRAY['reject_if_dangerous','reject_all','allow']),
    ('sanitize','ooxml_cdr','boolean',NULL,NULL,NULL),
    ('sanitize','ooxml_remove_external_rels','boolean',NULL,NULL,NULL),
    ('sanitize','ooxml_remove_doc_props','boolean',NULL,NULL,NULL),
    ('sanitize','svg_strip_metadata','boolean',NULL,NULL,NULL),
    ('sanitize','worker_isolation','boolean',NULL,NULL,NULL),
    ('sanitize','worker_timeout_ms','integer',1000,300000,NULL),
    ('sanitize','worker_memory_mb','integer',64,4096,NULL),
    ('sanitize','max_concurrent','integer',1,16,NULL),
    ('sanitize','max_input_mb','integer',1,2048,NULL),
    ('sanitize','zip_max_entries','integer',10,100000,NULL),
    ('sanitize','zip_max_uncompressed_mb','integer',1,8192,NULL),
    ('sanitize','zip_max_ratio','integer',2,10000,NULL),
    ('sanitize','on_sanitize_failure','enum',NULL,NULL,ARRAY['reject','keep_original']),
    ('sanitize','keep_geo_in_db','boolean',NULL,NULL,NULL),
    ('quarantine','inbound_encrypt_at_rest','boolean',NULL,NULL,NULL),
    ('quarantine','inbound_scan_on_receive','boolean',NULL,NULL,NULL),
    ('quarantine','inbound_scan_failure','enum',NULL,NULL,ARRAY['hold_unscanned','reject']),
    ('quarantine','quarantine_retention_days','integer',1,3650,NULL),
    ('quarantine','quarantine_key_rotation_days','integer',30,3650,NULL),
    ('quarantine','identity_scan_required','boolean',NULL,NULL,NULL),
    ('quarantine','identity_strip_metadata','boolean',NULL,NULL,NULL),
    ('quarantine','marketplace_require_package_scan','boolean',NULL,NULL,NULL),
    ('quarantine','marketplace_max_package_mb','integer',1,4096,NULL),
    ('quarantine','marketplace_scan_failure','enum',NULL,NULL,ARRAY['scan_pending','scan_fail'])
  ) AS t(section, key, kind, lo, hi, vals)
$$;

CREATE OR REPLACE FUNCTION public.admin_file_protection_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.file_protection_settings_json();
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_file_protection(p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; sec text; k text; v jsonb; spec record; cur_version integer; before jsonb; actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/', 'invalid', 'An object with sanitize and/or quarantine settings.'))));
  END IF;
  cur_version := coalesce((public.calc_setting('files.protection_version', '1'::jsonb) #>> '{}')::integer, 1);
  IF p_version IS NOT NULL AND p_version <> cur_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.file_protection_settings_json();
  FOR sec IN SELECT jsonb_object_keys(p_patch) LOOP
    IF sec NOT IN ('sanitize', 'quarantine') THEN
      errs := errs || public.reg_err_item('/' || sec, 'unknown_key', 'sanitize or quarantine.');
      CONTINUE;
    END IF;
    IF jsonb_typeof(p_patch -> sec) <> 'object' THEN
      errs := errs || public.reg_err_item('/' || sec, 'invalid', 'An object of settings.');
      CONTINUE;
    END IF;
    FOR k IN SELECT jsonb_object_keys(p_patch -> sec) LOOP
      v := p_patch -> sec -> k;
      SELECT * INTO spec FROM public.file_protection_key_spec() s WHERE s.section = sec AND s.key = k;
      IF NOT FOUND THEN
        errs := errs || public.reg_err_item('/' || sec || '/' || k, 'unknown_key', 'Unknown file protection setting.');
      ELSIF spec.kind = 'boolean' AND jsonb_typeof(v) <> 'boolean' THEN
        errs := errs || public.reg_err_item('/' || sec || '/' || k, 'invalid', 'true or false.');
      ELSIF spec.kind = 'integer' AND (jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)
          OR (v #>> '{}')::numeric < spec.lo OR (v #>> '{}')::numeric > spec.hi) THEN
        errs := errs || public.reg_err_item('/' || sec || '/' || k, 'out_of_range',
          format('A whole number from %s to %s.', spec.lo, spec.hi));
      ELSIF spec.kind = 'enum' AND (jsonb_typeof(v) <> 'string' OR NOT ((v #>> '{}') = ANY (spec.vals))) THEN
        errs := errs || public.reg_err_item('/' || sec || '/' || k, 'invalid',
          'One of: ' || array_to_string(spec.vals, ', ') || '.');
      END IF;
    END LOOP;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  FOR sec IN SELECT unnest(ARRAY['sanitize', 'quarantine']) LOOP
    IF p_patch ? sec THEN
      INSERT INTO public.settings (key, value, updated_by, updated_at)
      VALUES ('files.' || sec,
        coalesce(public.calc_setting('files.' || sec, '{}'::jsonb), '{}'::jsonb) || (p_patch -> sec), actor, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
    END IF;
  END LOOP;
  INSERT INTO public.settings (key, value, updated_by, updated_at)
  VALUES ('files.protection_version', to_jsonb(cur_version + 1), actor, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('file_protection_settings_save', 'file_protection_settings', 'files', before,
    jsonb_build_object('patch', p_patch, 'version', cur_version + 1), btrim(p_reason));
  RETURN public.file_protection_settings_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['file_protection_defaults()', 'file_protection_settings_json()',
    'file_protection_key_spec()', 'admin_file_protection_settings()',
    'admin_save_file_protection(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.file_protection_settings_json(),
      public.admin_file_protection_settings(), public.admin_save_file_protection(jsonb, text, integer) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.file_protection_settings_json(),
      public.admin_file_protection_settings(), public.admin_save_file_protection(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
