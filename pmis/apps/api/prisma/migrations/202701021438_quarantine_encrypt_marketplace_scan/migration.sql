-- 202701021438_quarantine_encrypt_marketplace_scan (file protection item 7, Ahmed 2026-12-16): held inbound bytes
-- and identity bytea are encrypted and really scanned; a Marketplace release carries its actual package,
-- hashed and scanned server-side, instead of a client-attested scan_status. Mirror:
-- db/sql/202701021438_quarantine_encrypt_marketplace_scan.sql (kept byte-identical to the prisma migration).
--
-- inbound_files gains enc_version (0 = legacy plaintext, 1 = sealed AES-256-GCM envelope in `data`),
-- scan_status (clean|infected|unscanned|unscanned_legacy), scan_signature and scanned_at. The new receiver
-- door inbound_store_file_v2 takes the SEALED bytes plus the real clamd verdict from the API (the HMAC proof
-- and the scan both live in the Node layer, gated by the same signed inbound_receive job context as 4086);
-- the plaintext size and hash stay the original file's, so every cap and duplicate rule is unchanged.
-- admin_inbound_file_data also returns enc_version/scan_status so attach can open and verify. The purge
-- honours files.quarantine.quarantine_retention_days (migration 12241 settings, default 30).
-- marketplace_releases gains package_storage_key/package_size_bytes/package_sha256: the package object in
-- ProtectedStorage (encrypted at rest, scanned on put), its size and the server-computed fingerprint.
-- admin_record_marketplace_release_v2 records a release ONLY with those server facts; a scan_pass without a
-- stored, scanned package is refused in the database as well as in the API. Existing releases keep their
-- rows; enabling one without a package stays possible only while marketplace_require_package_scan is off
-- (the API enforces the switch; the compatibility check is unchanged).

ALTER TABLE public.inbound_files ADD COLUMN IF NOT EXISTS enc_version integer NOT NULL DEFAULT 0 CHECK (enc_version IN (0, 1));
ALTER TABLE public.inbound_files ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'unscanned_legacy'
  CHECK (scan_status IN ('clean', 'infected', 'unscanned', 'unscanned_legacy'));
ALTER TABLE public.inbound_files ADD COLUMN IF NOT EXISTS scan_signature text;
ALTER TABLE public.inbound_files ADD COLUMN IF NOT EXISTS scanned_at timestamptz;

CREATE OR REPLACE FUNCTION public.inbound_store_file_v2(
  p_source uuid, p_request_nonce text, p_name text, p_sha text, p_plain_size integer,
  p_sealed bytea, p_scan_status text, p_scan_signature text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.inbound_requests%ROWTYPE; s public.inbound_sources%ROWTYPE; fid uuid; nm text := btrim(coalesce(p_name, ''));
BEGIN
  PERFORM public.inbound_require_files();
  SELECT * INTO s FROM public.inbound_sources WHERE id = p_source AND enabled AND archived_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('http', 403, 'status', 'rejected', 'reason', 'source_off'); END IF;
  IF p_plain_size IS NULL OR p_plain_size < 1 OR p_plain_size > 8388608 THEN RETURN jsonb_build_object('http', 413, 'status', 'rejected', 'reason', 'file_size'); END IF;
  IF p_sealed IS NULL OR octet_length(p_sealed) < 33 OR octet_length(p_sealed) > 8388608 + 4096 THEN RETURN jsonb_build_object('http', 413, 'status', 'rejected', 'reason', 'file_size'); END IF;
  IF nm !~ '^[^/\\\x01-\x1f]{1,120}$' OR nm ~ '^[.]+$' THEN RETURN jsonb_build_object('http', 422, 'status', 'rejected', 'reason', 'bad_name'); END IF;
  IF p_sha IS NULL OR p_sha !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('http', 422, 'status', 'rejected', 'reason', 'bad_hash'); END IF;
  IF p_scan_status IS NULL OR p_scan_status NOT IN ('clean', 'infected', 'unscanned') THEN RETURN jsonb_build_object('http', 422, 'status', 'rejected', 'reason', 'bad_scan_status'); END IF;
  SELECT * INTO r FROM public.inbound_requests WHERE source_id = p_source AND nonce = p_request_nonce AND status = 'accepted' AND record_id IS NOT NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('http', 404, 'status', 'rejected', 'reason', 'unknown_push'); END IF;
  IF r.received_at < now() - interval '1 day' THEN RETURN jsonb_build_object('http', 409, 'status', 'rejected', 'reason', 'push_too_old'); END IF;
  IF (SELECT count(*) FROM public.inbound_files f WHERE f.request_id = r.id) >= 5 THEN RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'too_many_files'); END IF;
  IF (SELECT coalesce(sum(f.size_bytes), 0) FROM public.inbound_files f WHERE f.request_id = r.id) + p_plain_size > 20971520 THEN RETURN jsonb_build_object('http', 413, 'status', 'rejected', 'reason', 'push_size'); END IF;
  IF (SELECT count(*) FROM public.inbound_files f WHERE f.source_id = p_source AND f.created_at >= date_trunc('day', now())) >= 500 THEN RETURN jsonb_build_object('http', 429, 'status', 'rejected', 'reason', 'daily_cap'); END IF;
  IF EXISTS (SELECT 1 FROM public.inbound_files f WHERE f.request_id = r.id AND f.sha256 = p_sha) THEN RETURN jsonb_build_object('http', 409, 'status', 'rejected', 'reason', 'duplicate'); END IF;
  INSERT INTO public.inbound_files (source_id, request_id, record_id, register_key, name, size_bytes, sha256, data,
      enc_version, scan_status, scan_signature, scanned_at)
  VALUES (p_source, r.id, r.record_id, s.register_key, nm, p_plain_size, p_sha, p_sealed,
      1, p_scan_status, nullif(btrim(coalesce(p_scan_signature, '')), ''),
      CASE WHEN p_scan_status = 'unscanned' THEN NULL ELSE now() END)
  RETURNING id INTO fid;
  RETURN jsonb_build_object('http', 202, 'status', 'held', 'file_id', fid, 'scan_status', p_scan_status);
END $$;

-- The held file for the API to attach: sealed bytes (enc_version 1) or legacy plaintext (0), with the verdict.
DROP FUNCTION IF EXISTS public.admin_inbound_file_data(uuid);
CREATE OR REPLACE FUNCTION public.admin_inbound_file_data(p_id uuid)
RETURNS TABLE (name text, register_key text, record_id uuid, data bytea, enc_version integer, scan_status text, sha256 text, source_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN QUERY SELECT f.name, f.register_key, f.record_id, f.data, f.enc_version, f.scan_status, f.sha256, f.source_id
    FROM public.inbound_files f WHERE f.id = p_id AND f.status = 'held' AND f.data IS NOT NULL;
END $$;

-- The admin list shows the verdict and whether the bytes are sealed, never the bytes.
CREATE OR REPLACE FUNCTION public.admin_inbound_files(p_source uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb) FROM (
    SELECT f.id, f.request_id, f.record_id, f.register_key, f.name, f.size_bytes, f.sha256, f.status,
           f.enc_version, f.scan_status, f.scan_signature, f.scanned_at,
           f.created_at, f.decided_at, f.decision_reason, f.slot_id
      FROM public.inbound_files f WHERE f.source_id = p_source ORDER BY f.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q);
END $$;

-- Retention from Settings (files.quarantine.quarantine_retention_days, default 30): undecided held files are
-- purged after that many days; the sealed bytes go with the row's data either way.
CREATE OR REPLACE FUNCTION public.inbound_files_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer; days integer;
BEGIN
  PERFORM public.inbound_require_files();
  days := coalesce(((public.calc_setting('files.quarantine', '{}'::jsonb) ->> 'quarantine_retention_days'))::integer, 30);
  days := least(greatest(days, 1), 3650);
  UPDATE public.inbound_files SET status = 'purged', data = NULL, decided_at = now(),
    decision_reason = 'not decided within ' || days || ' days (quarantine retention setting)'
   WHERE status = 'held' AND created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

ALTER TABLE public.marketplace_releases ADD COLUMN IF NOT EXISTS package_storage_key text;
ALTER TABLE public.marketplace_releases ADD COLUMN IF NOT EXISTS package_size_bytes bigint CHECK (package_size_bytes IS NULL OR package_size_bytes > 0);
ALTER TABLE public.marketplace_releases ADD COLUMN IF NOT EXISTS package_sha256 text CHECK (package_sha256 IS NULL OR package_sha256 ~ '^[0-9a-f]{64}$');

-- Record a release with its real package: fingerprint, scan verdict and date are computed by the server from
-- the uploaded bytes (the API scans and stores the package first, then calls this door). scan_pass is refused
-- without a stored package whose hash is the fingerprint.
CREATE OR REPLACE FUNCTION public.admin_record_marketplace_release_v2(
  p_card_key text, p_version text, p_package_storage_key text, p_package_size_bytes bigint, p_package_sha256 text,
  p_compat_min text, p_compat_max text, p_changelog_en text, p_changelog_ar text,
  p_scan_status text, p_scan_result text, p_depends_on text[], p_conflicts text[],
  p_settings_snapshot jsonb, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_scan_status IS NULL OR p_scan_status NOT IN ('scan_pending', 'scan_pass', 'scan_fail') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/scan_status', 'invalid', 'scan_pending, scan_pass or scan_fail.'))));
  END IF;
  IF p_package_storage_key IS NULL OR btrim(p_package_storage_key) = ''
     OR p_package_sha256 IS NULL OR p_package_sha256 !~ '^[0-9a-f]{64}$'
     OR p_package_size_bytes IS NULL OR p_package_size_bytes < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/package', 'required', 'The release package itself is required: it is hashed and scanned by the server.'))));
  END IF;
  INSERT INTO public.marketplace_releases (card_key, version, fingerprint, compat_min, compat_max,
      changelog_en, changelog_ar, scan_status, scan_result, scanned_at, depends_on, conflicts,
      settings_snapshot, released_by, package_storage_key, package_size_bytes, package_sha256)
  VALUES (p_card_key, p_version, p_package_sha256, p_compat_min, p_compat_max,
      nullif(btrim(coalesce(p_changelog_en, '')), ''), nullif(btrim(coalesce(p_changelog_ar, '')), ''),
      p_scan_status, nullif(btrim(coalesce(p_scan_result, '')), ''),
      CASE WHEN p_scan_status = 'scan_pending' THEN NULL ELSE now() END,
      coalesce(p_depends_on, '{}'), coalesce(p_conflicts, '{}'), p_settings_snapshot, public.app_actor(),
      p_package_storage_key, p_package_size_bytes, p_package_sha256)
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('marketplace_release_record', 'marketplace_release', rid::text, NULL,
    jsonb_build_object('card_key', p_card_key, 'version', p_version, 'fingerprint', p_package_sha256,
      'scan_status', p_scan_status, 'package_size_bytes', p_package_size_bytes), btrim(p_reason));
  RETURN rid;
END $$;

-- A later real rescan of a stored package (signature updates): the API re-scans the stored bytes and records
-- the new verdict here; scan_pass still needs the package columns filled.
CREATE OR REPLACE FUNCTION public.admin_marketplace_release_rescan(p_id uuid, p_scan_status text, p_scan_result text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.marketplace_releases%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_scan_status IS NULL OR p_scan_status NOT IN ('scan_pending', 'scan_pass', 'scan_fail') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/scan_status', 'invalid', 'scan_pending, scan_pass or scan_fail.'))));
  END IF;
  SELECT * INTO r FROM public.marketplace_releases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_scan_status = 'scan_pass' AND (r.package_storage_key IS NULL OR r.package_sha256 IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/scan_status', 'invalid', 'scan_pass needs a stored package that the server scanned.'))));
  END IF;
  UPDATE public.marketplace_releases
     SET scan_status = p_scan_status, scan_result = nullif(btrim(coalesce(p_scan_result, '')), ''),
         scanned_at = CASE WHEN p_scan_status = 'scan_pending' THEN NULL ELSE now() END,
         enabled = CASE WHEN p_scan_status = 'scan_pass' THEN enabled ELSE false END,
         row_version = row_version + 1
   WHERE id = p_id;
  PERFORM public.log_audit_write('marketplace_release_rescan', 'marketplace_release', p_id::text,
    jsonb_build_object('scan_status', r.scan_status),
    jsonb_build_object('scan_status', p_scan_status, 'scan_result', p_scan_result), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'scan_status', p_scan_status);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'inbound_store_file_v2(uuid,text,text,text,integer,bytea,text,text)',
    'admin_inbound_file_data(uuid)', 'admin_inbound_files(uuid,integer)', 'inbound_files_purge()',
    'admin_record_marketplace_release_v2(text,text,text,bigint,text,text,text,text,text,text,text,text[],text[],jsonb,text)',
    'admin_marketplace_release_rescan(uuid,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.inbound_store_file_v2(uuid,text,text,text,integer,bytea,text,text),
      public.admin_inbound_file_data(uuid), public.admin_inbound_files(uuid,integer), public.inbound_files_purge(),
      public.admin_record_marketplace_release_v2(text,text,text,bigint,text,text,text,text,text,text,text,text[],text[],jsonb,text),
      public.admin_marketplace_release_rescan(uuid,text,text,text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.inbound_store_file_v2(uuid,text,text,text,integer,bytea,text,text),
      public.admin_inbound_file_data(uuid), public.admin_inbound_files(uuid,integer), public.inbound_files_purge(),
      public.admin_record_marketplace_release_v2(text,text,text,bigint,text,text,text,text,text,text,text,text[],text[],jsonb,text),
      public.admin_marketplace_release_rescan(uuid,text,text,text) TO sham_app;
  END IF;
END $$;

-- The stored package of a release, for the API rescan door (System Admin only, never the bytes themselves).
CREATE OR REPLACE FUNCTION public.admin_marketplace_release_package(p_id uuid)
RETURNS TABLE (package_storage_key text, package_sha256 text, package_size_bytes bigint, scan_status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN QUERY SELECT r.package_storage_key, r.package_sha256, r.package_size_bytes, r.scan_status
    FROM public.marketplace_releases r WHERE r.id = p_id;
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.admin_marketplace_release_package(uuid) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION public.admin_marketplace_release_package(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.admin_marketplace_release_package(uuid) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_marketplace_release_package(uuid) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_marketplace_release_package(uuid) TO sham_app;
  END IF;
END $$;
