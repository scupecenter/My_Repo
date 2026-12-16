-- 10910 (Excel security items 4-9, Ahmed 2026-12-16): the complete Excel security settings.
-- Additive: one guarded setting and its doors; no table, column, permission or role changes.
-- Mirror: db/sql/10910_excel_security_settings.sql (kept identical to this file).
--
-- WHAT. The setting `imports.excel_security` holds every limit and switch of the Excel layer:
-- activation, signed-template requirement and legacy acceptance, file/uncompressed/entry/sheet/
-- row/column/cell limits, the isolated reader process (wall time, processor time, heap and resident memory, concurrency and queue), the virus scan requirement and
-- its failure mode, the per-person upload rate limit, artefact retention, and audit switches.
-- Defaults keep today's behaviour (5 MiB file, 40 MiB uncompressed) with the worker, scan and
-- rate limit on. The import engine reads the same values through excel_security_cfg(); the
-- process cache in imports/excel-security.ts mirrors these defaults and bounds.
-- DOOR. Changes only through admin_set_excel_security (System Admin or settings-edit delegate
-- for all regions, reason, If-Match version, audit excel_security_update); the key is guarded
-- by trigger, like `engines` (10900). Bounds are validated here again, so no write can widen
-- a limit past what the settings screen offers.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.excel_security',
        '{"enabled": true, "require_signed_template": false, "allow_legacy_unsigned": true, "accept_compatible_versions": true, "compatible_version_lag": 5, "max_file_bytes": 5242880, "max_uncompressed_bytes": 41943040, "max_entries": 500, "max_sheets": 128, "max_rows_per_sheet": 100000, "max_columns_per_sheet": 512, "max_cell_chars": 32767, "max_cells_total": 2000000, "worker_enabled": true, "worker_timeout_ms": 15000, "worker_cpu_ms": 10000, "worker_memory_mb": 256, "worker_rss_mb": 512, "worker_max_concurrent": 2, "worker_queue_max": 32, "worker_queue_timeout_ms": 15000, "virus_scan_required": true, "scan_failure": "fail_closed", "rate_limit_per_minute": 10, "retention_days": 30, "audit_rejections": true, "audit_acceptances": true}'::jsonb,
        '10910: Excel security — signed template identity, xlsx allowlist/XXE/limits, isolated worker probe, virus scan and rate limit gate, retention and audit.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION excel_security_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'imports.excel_security';
  RETURN '{"enabled": true, "require_signed_template": false, "allow_legacy_unsigned": true, "accept_compatible_versions": true, "compatible_version_lag": 5, "max_file_bytes": 5242880, "max_uncompressed_bytes": 41943040, "max_entries": 500, "max_sheets": 128, "max_rows_per_sheet": 100000, "max_columns_per_sheet": 512, "max_cell_chars": 32767, "max_cells_total": 2000000, "worker_enabled": true, "worker_timeout_ms": 15000, "worker_cpu_ms": 10000, "worker_memory_mb": 256, "worker_rss_mb": 512, "worker_max_concurrent": 2, "worker_queue_max": 32, "worker_queue_timeout_ms": 15000, "virus_scan_required": true, "scan_failure": "fail_closed", "rate_limit_per_minute": 10, "retention_days": 30, "audit_rejections": true, "audit_acceptances": true}'::jsonb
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
  bounds jsonb := '{"max_file_bytes":[1024,52428800],"max_uncompressed_bytes":[1024,209715200],"max_entries":[10,2000],"max_sheets":[1,512],"max_rows_per_sheet":[100,1048576],"max_columns_per_sheet":[10,16384],"max_cell_chars":[100,32767],"max_cells_total":[1000,20000000],"worker_timeout_ms":[1000,120000],"worker_cpu_ms":[100,120000],"worker_memory_mb":[64,2048],"worker_rss_mb":[128,4096],"worker_max_concurrent":[1,16],"worker_queue_max":[0,256],"worker_queue_timeout_ms":[0,120000],"rate_limit_per_minute":[0,600],"retention_days":[1,3650],"compatible_version_lag":[0,100]}'::jsonb;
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

DROP TRIGGER IF EXISTS b_settings_excel_security ON settings;
DROP TRIGGER IF EXISTS b_settings_excel_security_update ON settings;
DROP TRIGGER IF EXISTS b_settings_excel_security_delete ON settings;
CREATE TRIGGER b_settings_excel_security BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.excel_security') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_excel_security_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.excel_security' OR NEW.key = 'imports.excel_security') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_excel_security_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.excel_security') EXECUTE FUNCTION settings_guarded_keys();


-- Item 8 retention: Excel upload artefact log rows (stamped excel_artefact with the retention in
-- force when written) are deleted once they are older than the retention_days setting. Audit rows
-- (log_audit_write) are never touched. The daily job calls this; it returns the deleted count.
CREATE OR REPLACE FUNCTION excel_retention_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer; n integer;
BEGIN
  days := greatest(1, coalesce((public.excel_security_cfg() ->> 'retention_days')::integer, 30));
  DELETE FROM public.system_log
   WHERE context ->> 'excel_artefact' = 'true'
     AND created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['excel_security_cfg()', 'excel_security_json()', 'admin_set_excel_security(jsonb, text, integer)', 'excel_retention_purge()'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;

-- Registry registration for imports.excel_security, so the settings registry completeness check
-- stays empty and an admin sees the key in one place with its owner door and screen.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('imports.excel_security', 'imports', 'object',
   '{"enabled": true, "require_signed_template": false, "allow_legacy_unsigned": true, "accept_compatible_versions": true, "compatible_version_lag": 5, "max_file_bytes": 5242880, "max_uncompressed_bytes": 41943040, "max_entries": 500, "max_sheets": 128, "max_rows_per_sheet": 100000, "max_columns_per_sheet": 512, "max_cell_chars": 32767, "max_cells_total": 2000000, "worker_enabled": true, "worker_timeout_ms": 15000, "worker_cpu_ms": 10000, "worker_memory_mb": 256, "worker_rss_mb": 512, "worker_max_concurrent": 2, "worker_queue_max": 32, "worker_queue_timeout_ms": 15000, "virus_scan_required": true, "scan_failure": "fail_closed", "rate_limit_per_minute": 10, "retention_days": 30, "audit_rejections": true, "audit_acceptances": true}'::jsonb,
   'admin_set_excel_security', '/settings/data/imports',
   'Excel security: signed template identity, xlsx allowlist/XXE/limits, isolated worker, virus scan, rate limit, retention and audit (migration 10910).',
   'excel security settings (10910): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_signed_template","allow_legacy_unsigned","accept_compatible_versions","max_file_bytes","max_uncompressed_bytes","worker_enabled","virus_scan_required","rate_limit_per_minute","retention_days","audit_rejections","audit_acceptances"]}'::jsonb,
   '{"control":"json","section":"data/imports","label_en":"Excel security","label_ar":"أمان ملفات Excel","order":120}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/data/imports","en":"Imports settings screen","ar":"شاشة إعدادات الاستيراد"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
