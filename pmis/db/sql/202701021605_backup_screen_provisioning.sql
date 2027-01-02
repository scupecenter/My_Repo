-- 202701021605_backup_screen_provisioning: pgBackRest point-in-time backup and the
-- restic stored-files backup are prepared, activated and scheduled only from
-- Settings > Backup. The screen values live in the same backup.activation
-- setting (secrets sealed in the API, never returned); the privileged server
-- linking is done by the root helper the installer places beside a systemd
-- path unit (infra/backup/backup-provision.py), driven by the API from these
-- values. There is no manual sub-installer, no server file an admin edits
-- and no backup timer: the one API scheduler runs what the screen enabled.
-- Mirror: apps/api/prisma/migrations/202701021605_backup_screen_provisioning/migration.sql
-- (kept identical). Additive. SAFE TO REPEAT.

CREATE OR REPLACE FUNCTION public.backup_activation_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'backup.activation';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'destination', coalesce(nullif(v ->> 'destination', ''), 'local'),
    'schedule_hour', coalesce((v ->> 'schedule_hour')::int, 2),
    'retention_copies', coalesce((v ->> 'retention_copies')::int, 14),
    'endpoint', coalesce(v ->> 'endpoint', ''), 'bucket', coalesce(v ->> 'bucket', ''),
    'region', coalesce(nullif(v ->> 'region', ''), 'us-east-1'),
    'access_key', coalesce(v ->> 'access_key', ''),
    'has_secret', coalesce(v ->> 'secret_enc', '') <> '',
    'backup_field_mapping', coalesce(v -> 'field_mapping', '{}'::jsonb),
    'backup_conflict_policy', coalesce(nullif(v ->> 'conflict_policy', ''), 'manual'),
    'test_proof', v -> 'test_proof',
    'pitr_enabled', coalesce((v ->> 'pitr_enabled')::boolean, false),
    'pitr_repo1', coalesce(v ->> 'pitr_repo1', ''),
    'pitr_repo2', coalesce(v ->> 'pitr_repo2', ''),
    'pitr_weekly_repo', coalesce(v ->> 'pitr_weekly_repo', ''),
    'pitr_monthly_repo', coalesce(v ->> 'pitr_monthly_repo', ''),
    'pitr_s3_access_key', coalesce(v ->> 'pitr_s3_access_key', ''),
    'pitr_has_s3_secret', coalesce(v ->> 'pitr_s3_secret_enc', '') <> '',
    'pitr_sftp_host_fingerprints', CASE
      WHEN jsonb_typeof(v -> 'pitr_sftp_host_fingerprints') = 'object'
        THEN v -> 'pitr_sftp_host_fingerprints'
      WHEN coalesce(v ->> 'pitr_sftp_host_fingerprint', '') <> ''
        THEN jsonb_build_object('1', v ->> 'pitr_sftp_host_fingerprint')
      ELSE '{}'::jsonb END,
    'pitr_provisioned', v -> 'pitr_provisioned',
    'last_pitr_run', v -> 'last_pitr_run',
    'files_enabled', coalesce((v ->> 'files_enabled')::boolean, false),
    'files_repository', coalesce(v ->> 'files_repository', ''),
    'files_s3_access_key', coalesce(v ->> 'files_s3_access_key', ''),
    'files_has_password', coalesce(v ->> 'files_password_enc', '') <> '',
    'files_has_s3_secret', coalesce(v ->> 'files_s3_secret_enc', '') <> '',
    'files_sftp_host_fingerprint', coalesce(v ->> 'files_sftp_host_fingerprint', ''),
    'files_provisioned', v -> 'files_provisioned',
    'last_files_run', v -> 'last_files_run',
    'last_run', v -> 'last_run', 'last_restore', v -> 'last_restore',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.backup_activation_runtime_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; j jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'backup.activation';
  j := public.backup_activation_json();
  RETURN (j - 'has_secret' - 'pitr_has_s3_secret' - 'files_has_password'
            - 'files_has_s3_secret' - 'version' - 'updated_at' - 'updated_by')
    || jsonb_build_object(
      'secret_enc', coalesce(v ->> 'secret_enc', ''),
      'pitr_s3_secret_enc', coalesce(v ->> 'pitr_s3_secret_enc', ''),
      'files_password_enc', coalesce(v ->> 'files_password_enc', ''),
      'files_s3_secret_enc', coalesce(v ->> 'files_s3_secret_enc', ''));
END $$;

-- Save the screen provisioning values. The API validates the shapes and seals
-- the secrets before calling; this function merges only the allow-listed keys
-- and audits without any sealed value.
CREATE OR REPLACE FUNCTION public.backup_provision_config_save(p_json jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE merged jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('backup.activation', '{"enabled": false}'::jsonb,
    'Activation: backup destination, schedule and retention from Settings (secret sealed).', now())
  ON CONFLICT (key) DO NOTHING;
  merged := jsonb_build_object(
    'pitr_enabled', coalesce((p_json ->> 'pitr_enabled')::boolean, false),
    'pitr_repo1', coalesce(p_json ->> 'pitr_repo1', ''),
    'pitr_repo2', coalesce(p_json ->> 'pitr_repo2', ''),
    'pitr_weekly_repo', coalesce(p_json ->> 'pitr_weekly_repo', ''),
    'pitr_monthly_repo', coalesce(p_json ->> 'pitr_monthly_repo', ''),
    'pitr_s3_access_key', coalesce(p_json ->> 'pitr_s3_access_key', ''),
    'pitr_sftp_host_fingerprints', CASE
      WHEN jsonb_typeof(p_json -> 'pitr_sftp_host_fingerprints') = 'object'
        THEN p_json -> 'pitr_sftp_host_fingerprints' ELSE '{}'::jsonb END,
    'files_enabled', coalesce((p_json ->> 'files_enabled')::boolean, false),
    'files_repository', coalesce(p_json ->> 'files_repository', ''),
    'files_s3_access_key', coalesce(p_json ->> 'files_s3_access_key', ''),
    'files_sftp_host_fingerprint', coalesce(p_json ->> 'files_sftp_host_fingerprint', ''));
  IF coalesce(p_json ->> 'pitr_s3_secret_enc', '') <> '' THEN
    merged := merged || jsonb_build_object('pitr_s3_secret_enc', p_json ->> 'pitr_s3_secret_enc');
  ELSIF coalesce((p_json ->> 'pitr_clear_s3_secret')::boolean, false) THEN
    merged := merged || jsonb_build_object('pitr_s3_secret_enc', '');
  END IF;
  IF coalesce(p_json ->> 'files_password_enc', '') <> '' THEN
    merged := merged || jsonb_build_object('files_password_enc', p_json ->> 'files_password_enc');
  ELSIF coalesce((p_json ->> 'files_clear_password')::boolean, false) THEN
    merged := merged || jsonb_build_object('files_password_enc', '');
  END IF;
  IF coalesce(p_json ->> 'files_s3_secret_enc', '') <> '' THEN
    merged := merged || jsonb_build_object('files_s3_secret_enc', p_json ->> 'files_s3_secret_enc');
  ELSIF coalesce((p_json ->> 'files_clear_s3_secret')::boolean, false) THEN
    merged := merged || jsonb_build_object('files_s3_secret_enc', '');
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || merged,
    updated_at = clock_timestamp()
   WHERE key = 'backup.activation';
  PERFORM public.log_audit_write('backup_provision_update', 'setting', 'backup.activation',
    NULL, merged - 'pitr_s3_secret_enc' - 'files_password_enc' - 'files_s3_secret_enc',
    btrim(p_reason));
  RETURN public.backup_activation_json();
END $$;

CREATE OR REPLACE FUNCTION public.backup_activation_touch(p_kind text, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
-- grant-gate: reviewed internal outcome recorder; called only by the API backup
-- service (manual run, the one scheduler, provisioning, restore drill), kinds
-- are allow-listed below, EXECUTE is revoked from PUBLIC and granted to
-- sham_app only.
BEGIN
  IF p_kind NOT IN ('last_run', 'last_restore', 'last_pitr_run', 'last_files_run',
                    'pitr_provisioned', 'files_provisioned') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('backup.activation', '{"enabled": false}'::jsonb,
    'Activation: backup destination, schedule and retention from Settings (secret sealed).', now())
  ON CONFLICT (key) DO NOTHING;
  UPDATE public.settings SET value = jsonb_set(coalesce(value, '{}'::jsonb), ARRAY[p_kind], p_result)
   WHERE key = 'backup.activation';
  RETURN public.backup_activation_json();
END $$;

-- The unified last success now names the base-backup source 'pitr' (the
-- screen-provisioned pgBackRest run) instead of the former server-scripts
-- label; the proof rules for a Settings pg_dump run are unchanged.
CREATE OR REPLACE FUNCTION public.backup_last_success() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT row_to_json(r)::jsonb FROM (
    SELECT at, source, mode, type, repos, location, size_bytes, checksum, system_log_id FROM (
      SELECT l.at AS at, 'pitr'::text AS source, coalesce(l.context ->> 'mode', '') AS mode,
             coalesce(l.context ->> 'type', '') AS type, coalesce(l.context ->> 'repos', '') AS repos,
             NULL::text AS location, NULL::bigint AS size_bytes, NULL::text AS checksum, l.id AS system_log_id
      FROM public.system_log l
      WHERE l.source = 'backup' AND l.level = 'info' AND l.context ->> 'script' = 'db-backup'
        AND l.context ->> 'event' = 'backup_ok' AND l.context ->> 'type' IN ('full', 'diff')
      UNION ALL
      SELECT (s.value -> 'last_run' ->> 'at')::timestamptz, 'settings', 'settings', 'dump',
             coalesce(nullif(s.value -> 'last_run' ->> 'destination', ''),
                      CASE WHEN s.value -> 'last_run' ->> 'location' LIKE 's3://%' THEN 's3' ELSE 'local' END),
             s.value -> 'last_run' ->> 'location',
             CASE WHEN s.value -> 'last_run' ->> 'size_bytes' ~ '^[0-9]+$'
                  THEN (s.value -> 'last_run' ->> 'size_bytes')::bigint END,
             s.value -> 'last_run' ->> 'checksum', NULL::bigint
      FROM public.settings s
      WHERE s.key = 'backup.activation'
        AND s.value -> 'last_run' ->> 'ok' = 'true'
        AND s.value -> 'last_run' ->> 'at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
        AND s.value -> 'last_run' ->> 'checksum' ~ '^[0-9a-f]{64}$'
        AND s.value -> 'last_run' ->> 'size_bytes' ~ '^[1-9][0-9]*$'
        AND coalesce(nullif(s.value -> 'last_run' ->> 'destination', ''),
                     nullif(s.value -> 'last_run' ->> 'location', '')) IS NOT NULL
    ) u ORDER BY at DESC, (source = 'pitr') DESC LIMIT 1
  ) r
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'backup_activation_json()', 'backup_activation_runtime_json()',
      'backup_provision_config_save(jsonb,text)',
      'backup_activation_touch(text,jsonb)', 'backup_last_success()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Saving the destination must not wipe the provisioning values, the field
-- mapping or the recorded outcomes that share the setting: the save merges
-- over the stored object instead of replacing it (12434 behaviour otherwise).
CREATE OR REPLACE FUNCTION public.admin_save_backup_activation(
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
  UPDATE public.settings SET value = coalesce(old, '{}'::jsonb) || jsonb_build_object(
      'enabled', p_enabled, 'destination', p_destination, 'schedule_hour', p_schedule_hour,
      'retention_copies', p_retention, 'endpoint', coalesce(p_endpoint, ''), 'bucket', coalesce(p_bucket, ''),
      'region', coalesce(nullif(p_region, ''), 'us-east-1'), 'access_key', coalesce(p_access_key, ''),
      'secret_enc', secret),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'backup.activation';
  after := public.backup_activation_json();
  PERFORM public.log_audit_write('backup_activation_update', 'setting', 'backup.activation', before,
    after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.admin_save_backup_activation(boolean,text,int,int,text,text,text,text,text,boolean,text,integer) OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_save_backup_activation(boolean,text,int,int,text,text,text,text,text,boolean,text,integer) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_save_backup_activation(boolean,text,int,int,text,text,text,text,text,boolean,text,integer) TO sham_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_save_backup_activation(boolean,text,int,int,text,text,text,text,text,boolean,text,integer) TO sham_app';
  END IF;
END $$;

-- One atomic save of the whole Backup screen: destination, field
-- mapping/conflict policy and provisioning values in one transaction.
-- Any refusal rolls back all three; the screen is never half-saved.
CREATE OR REPLACE FUNCTION public.backup_activation_save_all(
  p_json jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE j jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  j := public.admin_save_backup_activation(
    coalesce((p_json ->> 'enabled')::boolean, false),
    coalesce(nullif(p_json ->> 'destination', ''), 'local'),
    coalesce((p_json ->> 'schedule_hour')::int, 2),
    coalesce((p_json ->> 'retention_copies')::int, 14),
    coalesce(p_json ->> 'endpoint', ''), coalesce(p_json ->> 'bucket', ''),
    coalesce(nullif(p_json ->> 'region', ''), 'us-east-1'),
    coalesce(p_json ->> 'access_key', ''),
    nullif(p_json ->> 'secret_enc', ''),
    coalesce((p_json ->> 'clear_secret')::boolean, false),
    p_reason, p_version);
  PERFORM public.backup_connector_config_save(jsonb_build_object(
    'field_mapping', coalesce(p_json -> 'field_mapping', '{}'::jsonb),
    'conflict_policy', coalesce(nullif(p_json ->> 'conflict_policy', ''), 'manual')),
    p_reason);
  j := public.backup_provision_config_save(p_json, p_reason);
  RETURN j;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.backup_activation_save_all(jsonb,text,integer) OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.backup_activation_save_all(jsonb,text,integer) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.backup_activation_save_all(jsonb,text,integer) TO sham_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.backup_activation_save_all(jsonb,text,integer) TO sham_app';
  END IF;
END $$;

-- The retired Drive door: the system-values switch and copy count of the
-- former upload script (8860) drive nothing since Drive became a screen
-- destination. Remove the dead keys from every layer and from the
-- system-values catalogue, so no screen offers a switch that does nothing.
SELECT set_config('app.region_ids', '*', true);
DELETE FROM public.settings_scoped
 WHERE key IN ('backup.drive_upload_enabled', 'backup.drive_keep_copies');
DELETE FROM public.settings
 WHERE key IN ('backup.drive_upload_enabled', 'backup.drive_keep_copies');
DELETE FROM public.settings_registry
 WHERE key IN ('backup.drive_upload_enabled', 'backup.drive_keep_copies');
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "backup.drive_upload_enabled"' IN def) = 0 THEN RETURN; END IF;
  def := regexp_replace(def,
    '\s*\{"group": "backup", "key": "backup\.drive_upload_enabled"[^}]*\},', '', 'g');
  def := regexp_replace(def,
    '\s*\{"group": "backup", "key": "backup\.drive_keep_copies"[^}]*\}', '', 'g');
  -- Removing rows can leave a doubled comma where they sat between other
  -- rows, or a trailing comma before the closing bracket: collapse both.
  def := regexp_replace(def, '\},(\s*),', '},\1', 'g');
  def := regexp_replace(def, ',(\s*)\]''::jsonb', '\1]''::jsonb');
  EXECUTE def;
END $$;

-- The setup wizard reads the live screen activation for its backup step,
-- not the retired Drive system-values keys.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.setup_status()'::regprocedure);
  IF position('backup.drive_upload_enabled' IN def) = 0 THEN RETURN; END IF;
  def := replace(def,
    '''backup_drive_upload_enabled'', (SELECT value FROM public.settings WHERE key = ''backup.drive_upload_enabled''),
      ''backup_drive_keep_copies'', (SELECT value FROM public.settings WHERE key = ''backup.drive_keep_copies'')',
    '''backup_destination'', (SELECT value ->> ''destination'' FROM public.settings WHERE key = ''backup.activation''),
      ''backup_enabled'', (SELECT (value ->> ''enabled'')::boolean FROM public.settings WHERE key = ''backup.activation'')');
  EXECUTE def;
END $$;
