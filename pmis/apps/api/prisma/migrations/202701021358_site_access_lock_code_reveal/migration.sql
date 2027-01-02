-- 202701021358_site_access_lock_code_reveal (P-M14): revealing a lock code ciphertext needed only the view grant of the register. It now needs the edit grant of
-- site_access (an existing right, no new permission key) and the step-up, and keeps its reason and its audit row. CREATE OR REPLACE of
-- site_access_lock_code_get only (9471 is not edited). Mirror: db/sql/202701021358_site_access_lock_code_reveal.sql (identical).

CREATE OR REPLACE FUNCTION site_access_lock_code_get(p_record uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; sec public.site_access_secrets%ROWTYPE;
BEGIN
  -- 9773 (P-M14): the view grant is not enough to reveal a lock code: it needs the register edit grant (no new key) and the step-up, checked here as well as in the API.
  rec := public.site_access_lock_code_record(p_record, 'edit');
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sec FROM public.site_access_secrets WHERE record_ref = rec.id::text;
  PERFORM public.log_audit_write('site_access_lock_code_read', 'register_record', rec.id::text,
    NULL::jsonb, jsonb_build_object('present', sec.id IS NOT NULL, 'key_version', sec.key_version), btrim(p_reason));
  IF sec.id IS NULL THEN
    RETURN jsonb_build_object('record_id', rec.id, 'present', false);
  END IF;
  RETURN jsonb_build_object('record_id', rec.id, 'present', true, 'ciphertext', sec.ciphertext,
    'key_version', sec.key_version, 'created_at', sec.created_at, 'rotated_at', sec.rotated_at);
END $$;
DO $$
BEGIN
  ALTER FUNCTION site_access_lock_code_get(uuid, text) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION site_access_lock_code_get(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION site_access_lock_code_get(uuid, text) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION site_access_lock_code_get(uuid, text) TO sham_app;
  END IF;
END $$;
