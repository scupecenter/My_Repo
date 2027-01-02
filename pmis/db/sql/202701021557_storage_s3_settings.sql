-- 202701021557_storage_s3_settings (TEST2-33, 2026-12-18): S3-compatible file storage gets a Settings door.
-- Setting storage.s3 = {enabled, endpoint, bucket, region, access_key, secret_enc}. The secret key
-- is sealed in the API (AES-256-GCM, AAD storage:s3) and never returned by the settings door
-- (has_secret only); storage_s3_runtime_json() is the app-only runtime read. Settings is the
-- only S3 source (direct activation): when the setting is off, local disk decides and the
-- server environment never activates S3.
-- Changed only through admin_save_storage_s3: admin.settings edit, reason, If-Match, audited as
-- storage_s3_update (the audit row never carries the secret). No table: the setting row only.
-- Mirror: db/sql/202701021557_storage_s3_settings.sql (kept identical).

CREATE OR REPLACE FUNCTION storage_s3_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'storage.s3';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'endpoint', coalesce(v ->> 'endpoint', ''),
    'bucket', coalesce(v ->> 'bucket', ''),
    'region', coalesce(nullif(v ->> 'region', ''), 'us-east-1'),
    'access_key', coalesce(v ->> 'access_key', ''),
    'has_secret', coalesce(v ->> 'secret_enc', '') <> '',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION storage_s3_runtime_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'storage.s3';
  v := coalesce(v, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'endpoint', coalesce(v ->> 'endpoint', ''),
    'bucket', coalesce(v ->> 'bucket', ''),
    'region', coalesce(nullif(v ->> 'region', ''), 'us-east-1'),
    'access_key', coalesce(v ->> 'access_key', ''),
    'secret_enc', coalesce(v ->> 'secret_enc', ''));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_storage_s3(
  p_enabled boolean, p_endpoint text, p_bucket text, p_region text, p_access_key text,
  p_secret_enc text, p_clear_secret boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; old jsonb; secret text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('storage.s3', '{"enabled": false}'::jsonb, 'TEST2-33: S3-compatible file storage from Settings (secret sealed). Changed only through admin_save_storage_s3.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'storage.s3' FOR UPDATE;
  cur := public.storage_s3_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  SELECT value INTO old FROM public.settings WHERE key = 'storage.s3';
  secret := CASE WHEN coalesce(p_clear_secret, false) THEN ''
                 WHEN coalesce(p_secret_enc, '') <> '' THEN p_secret_enc
                 ELSE coalesce(old ->> 'secret_enc', '') END;
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'Say whether S3 storage is on.'); END IF;
  IF coalesce(p_enabled, false) THEN
    IF coalesce(p_endpoint, '') !~ '^https?://[^[:space:]]+$' THEN errs := errs || public.reg_err_item('/endpoint', 'invalid', 'An http(s) endpoint URL.'); END IF;
    IF coalesce(p_bucket, '') !~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$' THEN errs := errs || public.reg_err_item('/bucket', 'invalid', 'A bucket name.'); END IF;
    IF coalesce(p_access_key, '') = '' THEN errs := errs || public.reg_err_item('/access_key', 'required', 'The access key.'); END IF;
    IF secret = '' THEN errs := errs || public.reg_err_item('/secret', 'required', 'The secret key.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
      'enabled', p_enabled, 'endpoint', coalesce(p_endpoint, ''), 'bucket', coalesce(p_bucket, ''),
      'region', coalesce(nullif(p_region, ''), 'us-east-1'), 'access_key', coalesce(p_access_key, ''),
      'secret_enc', secret),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'storage.s3';
  after := public.storage_s3_json();
  PERFORM public.log_audit_write('storage_s3_update', 'setting', 'storage.s3', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['storage_s3_json()', 'storage_s3_runtime_json()',
    'admin_save_storage_s3(boolean,text,text,text,text,text,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
