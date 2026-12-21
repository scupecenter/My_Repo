-- 9460_storage_door_proof: the storage metadata and maintenance doors need a signed job context (door rule).
--
-- WHY. The storage_meta_* doors (envelope rows with the wrapped data key, nonce and tag of every stored object), storage_scan_states,
-- storage_legacy_candidates, storage_expired_exports and storage_export_purged were executable by the application role with no check in the body: any
-- session could read the wrapped keys, swap them, flip a scan status, or mark an export purged.
--
-- WHAT THIS CHANGES. Bodies are the current ones plus one guard at the top. The LANGUAGE sql doors become plpgsql with the same result.
--   storage_meta_put, storage_meta_get, storage_meta_set_scan, storage_meta_delete: the signed job 'storage_object' (DbMetaStore opens it per call).
--   storage_scan_states: the same job, or a signed-in actor (the zip and media export flows call it inside the request transaction).
--   storage_meta_list, storage_meta_pending, storage_meta_rotation_batch, storage_meta_rewrap, storage_legacy_candidates, storage_expired_exports,
--   storage_export_purged: the signed job 'storage_maintenance' (key rotation, rescan, legacy encryption, export purge, the restore drill).
--   storage_malware_alert: the job 'storage_object' or 'storage_maintenance' (the upload scan and the rescan raise it through DbMetaStore).
-- Refusal is 42501. Owners, REVOKE and GRANT stay (CREATE OR REPLACE keeps them).
-- Mirror: db/sql/9460_storage_door_proof.sql (kept identical to prisma/migrations/9460_storage_door_proof/migration.sql).

CREATE OR REPLACE FUNCTION storage_meta_put(p_key text, p_driver text, p_key_id text, p_wrapped bytea, p_nonce bytea, p_tag bytea,
  p_sha256 text, p_size bigint, p_scan_status text, p_replace boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_object') THEN
    RAISE EXCEPTION 'storage metadata: the signed storage_object context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scan_status NOT IN ('clean', 'pending_rescan') THEN RAISE EXCEPTION 'storage meta: a new object is clean or pending a rescan' USING ERRCODE = 'check_violation'; END IF;
  IF p_replace THEN
    INSERT INTO public.stored_object_meta (storage_key, driver, key_id, wrapped_key, nonce, tag, plain_sha256, size_bytes, scan_status, scanned_at)
    VALUES (p_key, p_driver, p_key_id, p_wrapped, p_nonce, p_tag, p_sha256, p_size, p_scan_status, CASE WHEN p_scan_status = 'clean' THEN now() END)
    ON CONFLICT (storage_key) DO UPDATE SET driver = EXCLUDED.driver, key_id = EXCLUDED.key_id, wrapped_key = EXCLUDED.wrapped_key,
      nonce = EXCLUDED.nonce, tag = EXCLUDED.tag, plain_sha256 = EXCLUDED.plain_sha256, size_bytes = EXCLUDED.size_bytes
      -- the scan state is never changed by a replace (security review of 0048): an infected or pending object keeps its status,
      -- and an infected one cannot be replaced at all
      WHERE public.stored_object_meta.scan_status <> 'infected';
    IF EXISTS (SELECT 1 FROM public.stored_object_meta m WHERE m.storage_key = p_key AND m.scan_status = 'infected') THEN
      RAISE EXCEPTION 'storage meta: an infected object stays quarantined' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    INSERT INTO public.stored_object_meta (storage_key, driver, key_id, wrapped_key, nonce, tag, plain_sha256, size_bytes, scan_status, scanned_at)
    VALUES (p_key, p_driver, p_key_id, p_wrapped, p_nonce, p_tag, p_sha256, p_size, p_scan_status, CASE WHEN p_scan_status = 'clean' THEN now() END);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION storage_meta_set_scan(p_key text, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_object') THEN
    RAISE EXCEPTION 'storage metadata: the signed storage_object context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('clean', 'infected', 'pending_rescan') THEN RAISE EXCEPTION 'storage meta: unknown scan status' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.stored_object_meta SET scan_status = p_status, scanned_at = CASE WHEN p_status = 'pending_rescan' THEN scanned_at ELSE now() END
  WHERE storage_key = p_key AND scan_status <> 'infected';
END $$;

CREATE OR REPLACE FUNCTION storage_meta_delete(p_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_object') THEN
    RAISE EXCEPTION 'storage metadata: the signed storage_object context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stored_object_meta m WHERE m.storage_key = p_key AND m.scan_status = 'infected') THEN
    RAISE EXCEPTION 'storage meta: an infected object stays quarantined' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public.stored_object_meta WHERE storage_key = p_key;
END $$;

CREATE OR REPLACE FUNCTION storage_meta_rewrap(p_key text, p_from_key_id text, p_key_id text, p_wrapped bytea) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF octet_length(p_wrapped) <> 60 THEN RAISE EXCEPTION 'storage meta: wrapped key has the wrong size' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.stored_object_meta SET key_id = p_key_id, wrapped_key = p_wrapped WHERE storage_key = p_key AND key_id = p_from_key_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

CREATE OR REPLACE FUNCTION storage_meta_get(p_key text) RETURNS SETOF stored_object_meta
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_object') THEN
    RAISE EXCEPTION 'storage metadata: the signed storage_object context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT m.* FROM public.stored_object_meta m WHERE m.storage_key = p_key;
END $$;

CREATE OR REPLACE FUNCTION storage_scan_states(p_keys text[]) RETURNS TABLE (storage_key text, scan_status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_object' OR public.app_actor() IS NOT NULL) THEN
    RAISE EXCEPTION 'storage scan states: a signed storage_object context or a signed-in actor is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT k, coalesce(m.scan_status, 'legacy') FROM unnest(coalesce(p_keys, ARRAY[]::text[])) AS k LEFT JOIN public.stored_object_meta m ON m.storage_key = k
    WHERE cardinality(coalesce(p_keys, ARRAY[]::text[])) <= 10000;
END $$;

CREATE OR REPLACE FUNCTION storage_meta_pending(p_limit integer) RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT m.storage_key FROM public.stored_object_meta m WHERE m.scan_status = 'pending_rescan' ORDER BY m.created_at, m.storage_key LIMIT greatest(1, least(p_limit, 500));
END $$;

CREATE OR REPLACE FUNCTION storage_meta_list(p_after text, p_limit integer) RETURNS SETOF stored_object_meta
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT m.* FROM public.stored_object_meta m WHERE m.storage_key > coalesce(p_after, '') ORDER BY m.storage_key LIMIT greatest(1, least(p_limit, 500));
END $$;

CREATE OR REPLACE FUNCTION storage_meta_rotation_batch(p_active_key_id text, p_limit integer) RETURNS SETOF stored_object_meta
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT m.* FROM public.stored_object_meta m WHERE m.key_id <> p_active_key_id ORDER BY m.storage_key LIMIT greatest(1, least(p_limit, 500));
END $$;

CREATE OR REPLACE FUNCTION storage_legacy_candidates(p_limit integer) RETURNS TABLE (storage_key text, expected_sha256 text, size_bytes bigint, source text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT x.* FROM (
    SELECT f.storage_key, f.sha256, f.size_bytes, 'document_file'::text AS source FROM public.document_files f
    UNION ALL SELECT b.storage_key, b.sha256, b.size_bytes, 'blank_form' FROM public.document_blank_forms b
    UNION ALL SELECT j.storage_key, NULL::text, j.size_bytes, 'export_job' FROM public.document_export_jobs j
      WHERE j.storage_key IS NOT NULL AND j.purged_at IS NULL
  ) x
  WHERE x.storage_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.stored_object_meta m WHERE m.storage_key = x.storage_key)
  ORDER BY x.storage_key LIMIT greatest(1, least(p_limit, 500));
END $$;

CREATE OR REPLACE FUNCTION storage_expired_exports(p_limit integer) RETURNS TABLE (export_id uuid, storage_key text, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT j.id, j.storage_key, j.expires_at FROM public.document_export_jobs j
  WHERE j.storage_key IS NOT NULL AND j.purged_at IS NULL AND j.expires_at IS NOT NULL AND j.expires_at < now()
  ORDER BY j.expires_at, j.id LIMIT greatest(1, least(p_limit, 500));
END $$;

CREATE OR REPLACE FUNCTION storage_export_purged(p_export_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') = 'storage_maintenance') THEN
    RAISE EXCEPTION 'storage maintenance: the signed storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.document_export_jobs SET purged_at = now() WHERE id = p_export_id AND purged_at IS NULL;
END $$;

CREATE OR REPLACE FUNCTION storage_malware_alert(p_title text, p_detail jsonb, p_dedup text, p_user uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (coalesce(public.app_ctx_get('job_name'), '') IN ('storage_object', 'storage_maintenance')) THEN
    RAISE EXCEPTION 'storage malware alert: a signed storage_object or storage_maintenance context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.sec_alert_raise('malware_upload', 'high', left(p_title, 300), CASE WHEN p_detail IS NULL OR length(p_detail::text) <= 4000 THEN p_detail END,
    left(p_dedup, 200), p_user, NULL);
END $$;
