-- 12246: ClamAV on by default, full admin settings, distinct unscanned state, retro scan, signature-update rescan
-- (file protection item 1, approved 2026-12-16; carrier #1355 with migration 1121).
--
-- WHY. The upload scan was off by default in Settings and an upload stored while it was off (or with no
-- scanner configured) was stamped `clean` silently. Now: the scan is ON by default at install (installer +
-- config + this setting), an admin controls host/port/socket, timeout, failure mode, excluded types/sizes,
-- retro-scan batch, signature-update rescan, signature-check interval and alerts in Settings > Security,
-- a file that was not scanned is `unscanned` (never clean), enabling the scan requests a retro scan of
-- every unscanned/pending object, and a clamd signature-version change rescans every stored object.
--
-- WHAT. stored_object_meta gains the `unscanned` status, `rescan_due` and `scan_signature_version`
-- (the signature database version each file was last scanned with, stamped per file) and `generated`
-- (content the system itself generated: unscanned, never clean, but downloadable while the unscanned
-- download policy blocks user uploads). storage_meta_put/set_scan/pending accept it and
-- the pending queue is pending_rescan, then unscanned, then signature-due clean files.
-- storage_scan_counts() counts files by scan state; storage_mark_signature_rescan(version) marks
-- clean/unscanned files not scanned with that version due. security.options gains the malware_* fields
-- including malware_unscanned_download (block by default) with safe
-- defaults (missing keys read as the defaults, malware_scan/csp_enforce missing read as ON).
-- malware_scan_settings() is the upload-path read door; admin_set_malware_scan_settings(jsonb,reason,version)
-- is the System-Admin write door (audited security_options_update, retro flag on enable/request).
-- malware_signature_version/seen and malware_retro_scan_requested/done carry the job state.
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC,
-- owned by pmis_definer. No new table.
SELECT set_config('app.region_ids', '*', true);

-- 1. The unscanned state.
ALTER TABLE stored_object_meta DROP CONSTRAINT IF EXISTS stored_object_meta_scan_status_check;
ALTER TABLE stored_object_meta ADD CONSTRAINT stored_object_meta_scan_status_check
  CHECK (scan_status IN ('clean', 'unscanned', 'pending_rescan', 'infected'));
ALTER TABLE stored_object_meta ALTER COLUMN scan_status SET DEFAULT 'unscanned';
ALTER TABLE stored_object_meta ADD COLUMN IF NOT EXISTS rescan_due boolean NOT NULL DEFAULT false;
ALTER TABLE stored_object_meta ADD COLUMN IF NOT EXISTS scan_signature_version text;
ALTER TABLE stored_object_meta ADD COLUMN IF NOT EXISTS generated boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS stored_object_meta_rescan_due ON stored_object_meta (created_at, storage_key) WHERE rescan_due;

DROP FUNCTION IF EXISTS storage_meta_put(text, text, text, bytea, bytea, bytea, text, bigint, text, boolean);
CREATE OR REPLACE FUNCTION storage_meta_put(p_key text, p_driver text, p_key_id text, p_wrapped bytea, p_nonce bytea, p_tag bytea,
  p_sha256 text, p_size bigint, p_scan_status text, p_replace boolean DEFAULT false, p_generated boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_scan_status NOT IN ('clean', 'unscanned', 'pending_rescan') THEN RAISE EXCEPTION 'storage meta: a new object is clean, unscanned or pending a rescan' USING ERRCODE = 'check_violation'; END IF;
  IF p_replace THEN
    INSERT INTO public.stored_object_meta (storage_key, driver, key_id, wrapped_key, nonce, tag, plain_sha256, size_bytes, scan_status, scanned_at, generated)
    VALUES (p_key, p_driver, p_key_id, p_wrapped, p_nonce, p_tag, p_sha256, p_size, p_scan_status, CASE WHEN p_scan_status = 'clean' THEN now() END, p_generated)
    ON CONFLICT (storage_key) DO UPDATE SET driver = EXCLUDED.driver, key_id = EXCLUDED.key_id, wrapped_key = EXCLUDED.wrapped_key,
      nonce = EXCLUDED.nonce, tag = EXCLUDED.tag, plain_sha256 = EXCLUDED.plain_sha256, size_bytes = EXCLUDED.size_bytes,
      -- a replaced object takes the NEW scan verdict (gap fix): unscanned never inherits clean, clean never stays unscanned,
      -- and the old signature stamp/due flag never carries over to the new bytes
      scan_status = EXCLUDED.scan_status, generated = EXCLUDED.generated, rescan_due = false, scan_signature_version = NULL,
      scanned_at = CASE WHEN EXCLUDED.scan_status = 'clean' THEN now() ELSE NULL END
      WHERE public.stored_object_meta.scan_status <> 'infected';
    IF EXISTS (SELECT 1 FROM public.stored_object_meta m WHERE m.storage_key = p_key AND m.scan_status = 'infected') THEN
      RAISE EXCEPTION 'storage meta: an infected object stays quarantined' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    INSERT INTO public.stored_object_meta (storage_key, driver, key_id, wrapped_key, nonce, tag, plain_sha256, size_bytes, scan_status, scanned_at, generated)
    VALUES (p_key, p_driver, p_key_id, p_wrapped, p_nonce, p_tag, p_sha256, p_size, p_scan_status, CASE WHEN p_scan_status = 'clean' THEN now() END, p_generated);
  END IF;
END $$;

DROP FUNCTION IF EXISTS storage_meta_set_scan(text, text);
-- A verdict (clean/infected) stamps scanned_at and the signature version it was scanned with, and clears rescan_due.
CREATE OR REPLACE FUNCTION storage_meta_set_scan(p_key text, p_status text, p_signature_version text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_status NOT IN ('clean', 'unscanned', 'infected', 'pending_rescan') THEN RAISE EXCEPTION 'storage meta: unknown scan status' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.stored_object_meta
     SET scan_status = p_status,
         scanned_at = CASE WHEN p_status IN ('pending_rescan', 'unscanned') THEN scanned_at ELSE now() END,
         scan_signature_version = CASE WHEN p_status IN ('clean', 'infected') THEN coalesce(p_signature_version, scan_signature_version) ELSE scan_signature_version END,
         rescan_due = CASE WHEN p_status IN ('clean', 'infected') THEN false ELSE rescan_due END
   WHERE storage_key = p_key AND scan_status <> 'infected';
END $$;

-- The (retro) scan queue, oldest first: pending files, then unscanned (the retro scan), then clean
-- files a signature update marked due. Clean due files stay downloadable (they passed the previous
-- signatures); unscanned user uploads stay blocked while malware_unscanned_download=block.
CREATE OR REPLACE FUNCTION storage_meta_pending(p_limit integer) RETURNS SETOF text
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp STABLE AS $$
  SELECT m.storage_key FROM public.stored_object_meta m
   WHERE m.scan_status IN ('pending_rescan', 'unscanned')
      OR (m.rescan_due AND m.scan_status = 'clean')
   ORDER BY CASE m.scan_status WHEN 'pending_rescan' THEN 0 WHEN 'unscanned' THEN 1 ELSE 2 END,
            m.created_at, m.storage_key LIMIT greatest(1, least(p_limit, 500));
$$;

-- Stored files by scan state, plus the signature database version last seen (Settings counts).
CREATE OR REPLACE FUNCTION storage_scan_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
    'clean', count(*) FILTER (WHERE scan_status = 'clean'),
    'unscanned', count(*) FILTER (WHERE scan_status = 'unscanned'),
    'pending_rescan', count(*) FILTER (WHERE scan_status = 'pending_rescan'),
    'infected', count(*) FILTER (WHERE scan_status = 'infected'),
    'rescan_due', count(*) FILTER (WHERE rescan_due AND scan_status <> 'infected')))
  INTO r FROM public.stored_object_meta;
  RETURN r || jsonb_build_object('signature_version',
    (SELECT value -> 'version' FROM public.settings WHERE key = 'security.malware_signature'));
END $$;

-- Signature update: every clean or unscanned file not yet scanned with this signature version becomes
-- due for a rescan. Returns how many were newly marked.
CREATE OR REPLACE FUNCTION storage_mark_signature_rescan(p_version text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  UPDATE public.stored_object_meta SET rescan_due = true
   WHERE scan_status IN ('clean', 'unscanned') AND NOT rescan_due
     AND (scan_signature_version IS NULL OR scan_signature_version <> p_version);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- 2. Settings: defaults ON, full ClamAV fields sanitised on read.
INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.options', '{"malware_scan": true, "csp_enforce": true}'::jsonb,
        'Upload malware scan (ON by default at install) with full ClamAV admin settings, and page policy enforcement (on by default). Changed only through admin_set_malware_scan_settings / admin_set_security_options.', now())
ON CONFLICT (key) DO NOTHING;
-- A row nobody ever changed (the 1121 shipped default) turns ON; an admin's explicit choice is kept.
UPDATE settings SET value = value || '{"malware_scan": true}'::jsonb
 WHERE key = 'security.options' AND updated_by IS NULL;

CREATE OR REPLACE FUNCTION security_options_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.options';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'malware_scan', CASE WHEN jsonb_typeof(v -> 'malware_scan') = 'boolean' THEN (v ->> 'malware_scan')::boolean ELSE true END,
    'csp_enforce', CASE WHEN jsonb_typeof(v -> 'csp_enforce') = 'boolean' THEN (v ->> 'csp_enforce')::boolean ELSE true END,
    'malware_socket', CASE WHEN jsonb_typeof(v -> 'malware_socket') = 'string' AND btrim(v ->> 'malware_socket') <> '' THEN v -> 'malware_socket' ELSE 'null'::jsonb END,
    'malware_host', coalesce(nullif(btrim(v ->> 'malware_host'), ''), '127.0.0.1'),
    'malware_port', CASE WHEN jsonb_typeof(v -> 'malware_port') = 'number' AND (v ->> 'malware_port')::int BETWEEN 1 AND 65535 THEN (v ->> 'malware_port')::int ELSE 3310 END,
    'malware_timeout_ms', CASE WHEN jsonb_typeof(v -> 'malware_timeout_ms') = 'number' AND (v ->> 'malware_timeout_ms')::int BETWEEN 1000 AND 900000 THEN (v ->> 'malware_timeout_ms')::int ELSE 120000 END,
    'malware_failure_mode', CASE WHEN v ->> 'malware_failure_mode' = 'fail_open' THEN 'fail_open' ELSE 'fail_closed' END,
    'malware_unscanned_download', CASE WHEN v ->> 'malware_unscanned_download' = 'allow' THEN 'allow' ELSE 'block' END,
    'malware_excluded_extensions', CASE WHEN jsonb_typeof(v -> 'malware_excluded_extensions') = 'array' THEN v -> 'malware_excluded_extensions' ELSE '[]'::jsonb END,
    'malware_excluded_max_bytes', CASE WHEN jsonb_typeof(v -> 'malware_excluded_max_bytes') = 'number' AND (v ->> 'malware_excluded_max_bytes')::bigint >= 0 THEN (v ->> 'malware_excluded_max_bytes')::bigint ELSE 0 END,
    'malware_retro_scan_batch', CASE WHEN jsonb_typeof(v -> 'malware_retro_scan_batch') = 'number' AND (v ->> 'malware_retro_scan_batch')::int BETWEEN 1 AND 500 THEN (v ->> 'malware_retro_scan_batch')::int ELSE 200 END,
    'malware_rescan_on_signature_update', CASE WHEN jsonb_typeof(v -> 'malware_rescan_on_signature_update') = 'boolean' THEN (v ->> 'malware_rescan_on_signature_update')::boolean ELSE true END,
    'malware_signature_check_minutes', CASE WHEN jsonb_typeof(v -> 'malware_signature_check_minutes') = 'number' AND (v ->> 'malware_signature_check_minutes')::int BETWEEN 1 AND 10080 THEN (v ->> 'malware_signature_check_minutes')::int ELSE 60 END,
    'malware_alerts_enabled', CASE WHEN jsonb_typeof(v -> 'malware_alerts_enabled') = 'boolean' THEN (v ->> 'malware_alerts_enabled')::boolean ELSE true END);
END $$;

CREATE OR REPLACE FUNCTION security_options_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.security_options_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.options';
  RETURN c || jsonb_build_object(
    'malware_unscanned_count', (SELECT count(*)::int FROM public.stored_object_meta m WHERE m.scan_status IN ('unscanned', 'pending_rescan')),
    'scan_counts', public.storage_scan_counts(),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.options'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

-- The upload-path read door (signed-in person or signed job, like security_option_active).
CREATE OR REPLACE FUNCTION malware_scan_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.security_options_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'enabled', c -> 'malware_scan', 'socket', c -> 'malware_socket', 'host', c -> 'malware_host',
    'port', c -> 'malware_port', 'timeout_ms', c -> 'malware_timeout_ms', 'failure_mode', c -> 'malware_failure_mode',
    'excluded_extensions', c -> 'malware_excluded_extensions', 'excluded_max_bytes', c -> 'malware_excluded_max_bytes',
    'retro_scan_batch', c -> 'malware_retro_scan_batch', 'rescan_on_signature_update', c -> 'malware_rescan_on_signature_update',
    'signature_check_minutes', c -> 'malware_signature_check_minutes', 'alerts_enabled', c -> 'malware_alerts_enabled',
    'unscanned_download', c -> 'malware_unscanned_download');
END $$;

-- Job state: last signature version seen + retro-scan request, in guarded settings rows.
INSERT INTO settings (key, value, description, updated_at) VALUES
  ('security.malware_signature', '{"version": null, "retro_scan_requested": false}'::jsonb,
   'ClamAV signature version last seen and the retro-scan request flag (item 1). Written only through malware_signature_seen / malware_retro_scan_done and the admin settings door.', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_malware_signature ON settings;
DROP TRIGGER IF EXISTS b_settings_malware_signature_update ON settings;
DROP TRIGGER IF EXISTS b_settings_malware_signature_delete ON settings;
CREATE TRIGGER b_settings_malware_signature BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.malware_signature') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_malware_signature_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.malware_signature' OR NEW.key = 'security.malware_signature') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_malware_signature_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.malware_signature') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION malware_signature_version() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT nullif(value ->> 'version', '') FROM public.settings WHERE key = 'security.malware_signature';
$$;
CREATE OR REPLACE FUNCTION malware_signature_seen(p_version text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.malware_signature', jsonb_build_object('version', p_version, 'retro_scan_requested', false), 'ClamAV signature state (item 1).', now())
  ON CONFLICT (key) DO UPDATE SET value = public.settings.value || jsonb_build_object('version', p_version), updated_at = clock_timestamp();
END $$;
CREATE OR REPLACE FUNCTION malware_retro_scan_requested() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((value ->> 'retro_scan_requested')::boolean, false) FROM public.settings WHERE key = 'security.malware_signature';
$$;
CREATE OR REPLACE FUNCTION malware_retro_scan_done() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.settings SET value = value || '{"retro_scan_requested": false}'::jsonb, updated_at = clock_timestamp()
   WHERE key = 'security.malware_signature';
END $$;

-- The admin write door: full settings, audited, retro scan requested on enable or on demand.
CREATE OR REPLACE FUNCTION admin_set_malware_scan_settings(p jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; merged jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the scan and page policy options.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The settings are a JSON object.'); END IF;
  IF p ? 'malware_unscanned_download' AND p ->> 'malware_unscanned_download' NOT IN ('block', 'allow') THEN
    PERFORM public.wfe_err1('/malware_unscanned_download', 'invalid', 'Unscanned downloads are blocked or allowed.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.options', '{"malware_scan": true, "csp_enforce": true}'::jsonb, 'Upload malware scan and page policy (item 1).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.options' FOR UPDATE;
  cur := public.security_options_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  merged := (SELECT jsonb_object_agg(k, coalesce(p -> k, cur -> k)) FROM unnest(ARRAY[
    'malware_scan','csp_enforce','malware_socket','malware_host','malware_port','malware_timeout_ms',
    'malware_failure_mode','malware_unscanned_download','malware_excluded_extensions','malware_excluded_max_bytes','malware_retro_scan_batch',
    'malware_rescan_on_signature_update','malware_signature_check_minutes','malware_alerts_enabled']) AS k);
  IF merged = (cur - 'malware_unscanned_count' - 'scan_counts' - 'updated_at' - 'updated_by' - 'version' - 'can_edit')
     AND coalesce((p ->> 'malware_retro_scan_now')::boolean, false) = false THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the options in force.'));
  END IF;
  UPDATE public.settings SET value = merged, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.options';
  -- Enabling the scan (or asking now) retro-scans every unscanned/pending object.
  IF ((merged ->> 'malware_scan')::boolean AND NOT (cur ->> 'malware_scan')::boolean)
     OR coalesce((p ->> 'malware_retro_scan_now')::boolean, false) THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('security.malware_signature', '{"version": null, "retro_scan_requested": true}'::jsonb, 'ClamAV signature state (item 1).', now())
    ON CONFLICT (key) DO UPDATE SET value = public.settings.value || '{"retro_scan_requested": true}'::jsonb, updated_at = clock_timestamp();
  END IF;
  res := public.security_options_state();
  PERFORM public.log_audit_write('security_options_update', 'setting', 'security.options',
    cur - 'malware_unscanned_count' - 'scan_counts' - 'updated_at' - 'updated_by' - 'version' - 'can_edit',
    res - 'malware_unscanned_count' - 'scan_counts' - 'updated_at' - 'updated_by' - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

-- The 1121 two-switch door keeps the full settings (it is the page-policy revert path).
CREATE OR REPLACE FUNCTION admin_set_security_options(p_malware_scan boolean, p_csp_enforce boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.admin_set_malware_scan_settings(
    public.security_options_cfg() || jsonb_build_object('malware_scan', p_malware_scan, 'csp_enforce', p_csp_enforce),
    p_reason, p_version);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['storage_meta_put(text,text,text,bytea,bytea,bytea,text,bigint,text,boolean,boolean)',
    'storage_meta_set_scan(text,text,text)', 'storage_meta_pending(integer)',
    'storage_scan_counts()', 'storage_mark_signature_rescan(text)',
    'security_options_cfg()', 'security_options_state()', 'malware_scan_settings()',
    'malware_signature_version()', 'malware_signature_seen(text)',
    'malware_retro_scan_requested()', 'malware_retro_scan_done()',
    'admin_set_malware_scan_settings(jsonb,text,integer)', 'admin_set_security_options(boolean,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION storage_meta_put(text,text,text,bytea,bytea,bytea,text,bigint,text,boolean,boolean),
      storage_meta_set_scan(text,text,text), storage_meta_pending(integer),
      storage_scan_counts(), storage_mark_signature_rescan(text),
      security_options_state(), malware_scan_settings(),
      malware_signature_version(), malware_signature_seen(text),
      malware_retro_scan_requested(), malware_retro_scan_done(),
      admin_set_malware_scan_settings(jsonb,text,integer), admin_set_security_options(boolean,boolean,text,integer) TO pmis_app;
    REVOKE ALL ON FUNCTION security_options_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('security_options_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.options', 'malware_scan_default', true, 'unscanned_state', true,
          'read', 'malware_scan_settings', 'write', 'admin_set_malware_scan_settings',
          'retro_scan', 'malware_retro_scan_requested', 'signature_rescan', 'malware_signature_version',
          'unscanned_download', 'block', 'scan_counts', 'storage_scan_counts'),
        'ClamAV on by default with full admin settings, distinct unscanned state, retro scan on enable and rescan on signature update (file protection item 1).');
