-- 10920 (EXCEL-07, Master decision 335, Ahmed 2026-12-16): the Excel download rate limit moves
-- into the Excel settings. Additive: one key in the guarded `imports.excel_security` setting.
-- Mirror: db/sql/10920_excel_download_rate_limit.sql (kept identical to this file).
--
-- WHAT. `download_rate_limit_per_minute` (default 10, bounds 0-600, 0 = no limit) is the
-- per-person rate of Excel downloads: template downloads and xlsx exports. It replaces the
-- operational `rate.export_per_minute` for Excel downloads, so Settings > Data > Imports >
-- Excel security governs both directions (upload `rate_limit_per_minute`, download this key);
-- non-Excel exports (PDF pack) keep the operational limit. Existing stored settings gain the
-- default through excel_security_cfg() merging; no stored value is rewritten or lost.
-- DOOR. Unchanged: admin_set_excel_security only (System Admin or settings-edit delegate for
-- all regions, reason, If-Match, audit excel_security_update); bounds validated here again.

CREATE OR REPLACE FUNCTION excel_security_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'imports.excel_security';
  RETURN '{"enabled": true, "require_signed_template": false, "allow_legacy_unsigned": true, "accept_compatible_versions": true, "compatible_version_lag": 5, "max_file_bytes": 5242880, "max_uncompressed_bytes": 41943040, "max_entries": 500, "max_sheets": 128, "max_rows_per_sheet": 100000, "max_columns_per_sheet": 512, "max_cell_chars": 32767, "max_cells_total": 2000000, "worker_enabled": true, "worker_timeout_ms": 15000, "worker_cpu_ms": 10000, "worker_memory_mb": 256, "worker_rss_mb": 512, "worker_max_concurrent": 2, "worker_queue_max": 32, "worker_queue_timeout_ms": 15000, "virus_scan_required": true, "scan_failure": "fail_closed", "rate_limit_per_minute": 10, "download_rate_limit_per_minute": 10, "retention_days": 30, "audit_rejections": true, "audit_acceptances": true}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION excel_security_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.excel_security';
  RETURN public.excel_security_cfg() || jsonb_build_object(
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('imports.excel_security'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_excel_security(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur jsonb; res jsonb; k text; lo integer; hi integer;
  bool_keys text[] := ARRAY['enabled','require_signed_template','allow_legacy_unsigned','accept_compatible_versions','worker_enabled','virus_scan_required','audit_rejections','audit_acceptances'];
  bounds jsonb := '{"max_file_bytes":[1024,52428800],"max_uncompressed_bytes":[1024,209715200],"max_entries":[10,2000],"max_sheets":[1,512],"max_rows_per_sheet":[100,1048576],"max_columns_per_sheet":[10,16384],"max_cell_chars":[100,32767],"max_cells_total":[1000,20000000],"worker_timeout_ms":[1000,120000],"worker_cpu_ms":[100,120000],"worker_memory_mb":[64,2048],"worker_rss_mb":[128,4096],"worker_max_concurrent":[1,16],"worker_queue_max":[0,256],"worker_queue_timeout_ms":[0,120000],"rate_limit_per_minute":[0,600],"download_rate_limit_per_minute":[0,600],"retention_days":[1,3650],"compatible_version_lag":[0,100]}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) key
                WHERE key NOT IN (SELECT jsonb_object_keys(public.excel_security_cfg()))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown Excel security settings.')));
  END IF;
  FOREACH k IN ARRAY bool_keys LOOP
    IF jsonb_typeof(p_value -> k) <> 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'The switches must be true or false.')));
    END IF;
  END LOOP;
  FOR k, lo, hi IN SELECT key, (value ->> 0)::integer, (value ->> 1)::integer FROM jsonb_each(bounds) LOOP
    IF (p_value ->> k) !~ '^[0-9]+$' OR (p_value ->> k)::bigint NOT BETWEEN lo AND hi THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || k, 'invalid', 'Between ' || lo || ' and ' || hi || '.')));
    END IF;
  END LOOP;
  IF coalesce(p_value ->> 'scan_failure', '') NOT IN ('fail_closed', 'fail_open') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scan_failure', 'invalid', 'Choose fail_closed or fail_open.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.excel_security', public.excel_security_cfg(), '10910: Excel security settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.excel_security' FOR UPDATE;
  cur := public.excel_security_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'imports.excel_security';
  res := public.excel_security_json();
  PERFORM public.log_audit_write('excel_security_update', 'setting', 'imports.excel_security', cur, res, btrim(p_reason));
  RETURN res;
END $$;


DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['excel_security_cfg()', 'excel_security_json()', 'admin_set_excel_security(jsonb, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
