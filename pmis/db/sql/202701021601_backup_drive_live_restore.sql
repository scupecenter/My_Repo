-- 202701021601_backup_drive_live_restore: Google Drive becomes a backup destination activated
-- from the Backup screen (folder id in endpoint, service account email in access_key,
-- private key sealed in secret_enc, never returned; real connection test in the API),
-- and the live restore door records through the same last_restore touch. Only the
-- destination validation of admin_save_backup_activation changes; the sealed secret,
-- reason, If-Match and audit behaviour of 12422 are preserved exactly.
-- Mirror: db/sql/202701021601_backup_drive_live_restore.sql (kept identical).

CREATE OR REPLACE FUNCTION admin_save_backup_activation(
  p_enabled boolean, p_destination text, p_schedule_hour int, p_retention int,
  p_endpoint text, p_bucket text, p_region text, p_access_key text,
  p_secret_enc text, p_clear_secret boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; old jsonb; secret text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('backup.activation', '{"enabled": false}'::jsonb, 'Activation: backup destination, schedule and retention from Settings (secret sealed). Changed only through admin_save_backup_activation.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'backup.activation' FOR UPDATE;
  cur := public.backup_activation_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  SELECT value INTO old FROM public.settings WHERE key = 'backup.activation';
  secret := CASE WHEN coalesce(p_clear_secret, false) THEN ''
                 WHEN coalesce(p_secret_enc, '') <> '' THEN p_secret_enc
                 ELSE coalesce(old ->> 'secret_enc', '') END;
  IF p_destination NOT IN ('local', 's3', 'drive') THEN errs := errs || public.reg_err_item('/destination', 'invalid', 'Local disk, S3 or Google Drive.'); END IF;
  IF p_schedule_hour IS NULL OR p_schedule_hour < 0 OR p_schedule_hour > 23 THEN errs := errs || public.reg_err_item('/schedule_hour', 'invalid', 'An hour from 0 to 23.'); END IF;
  IF p_retention IS NULL OR p_retention < 1 OR p_retention > 365 THEN errs := errs || public.reg_err_item('/retention_copies', 'invalid', 'From 1 to 365 copies.'); END IF;
  IF coalesce(p_enabled, false) AND p_destination = 's3' THEN
    IF coalesce(p_endpoint, '') !~ '^https?://[^[:space:]]+$' THEN errs := errs || public.reg_err_item('/endpoint', 'invalid', 'An http(s) endpoint URL.'); END IF;
    IF coalesce(p_bucket, '') !~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$' THEN errs := errs || public.reg_err_item('/bucket', 'invalid', 'A bucket name.'); END IF;
    IF coalesce(p_access_key, '') = '' THEN errs := errs || public.reg_err_item('/access_key', 'required', 'The access key.'); END IF;
    IF secret = '' THEN errs := errs || public.reg_err_item('/secret', 'required', 'The secret key.'); END IF;
  END IF;
  IF coalesce(p_enabled, false) AND p_destination = 'drive' THEN
    IF coalesce(p_endpoint, '') = '' THEN errs := errs || public.reg_err_item('/endpoint', 'required', 'The Drive folder id.'); END IF;
    IF coalesce(p_access_key, '') !~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN errs := errs || public.reg_err_item('/access_key', 'invalid', 'The Drive service account email.'); END IF;
    IF secret = '' THEN errs := errs || public.reg_err_item('/secret', 'required', 'The sealed service account private key.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object(
      'enabled', p_enabled, 'destination', p_destination, 'schedule_hour', p_schedule_hour,
      'retention_copies', p_retention, 'endpoint', coalesce(p_endpoint, ''), 'bucket', coalesce(p_bucket, ''),
      'region', coalesce(nullif(p_region, ''), 'us-east-1'), 'access_key', coalesce(p_access_key, ''),
      'secret_enc', secret, 'last_run', old -> 'last_run', 'last_restore', old -> 'last_restore'),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'backup.activation';
  after := public.backup_activation_json();
  PERFORM public.log_audit_write('backup_activation_update', 'setting', 'backup.activation', before,
    after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

