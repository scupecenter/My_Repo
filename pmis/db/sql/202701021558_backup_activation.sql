-- 202701021558_backup_activation (activation quota 4): backup destination, schedule and retention become
-- Settings (setting backup.activation), with the S3 secret sealed in the API and never returned.
-- Changed only through admin_save_backup_activation: admin.settings edit, reason, If-Match, audited
-- as backup_activation_update (the audit row never carries the secret). backup_activation_touch is
-- the app-only last-run/last-restore record the scheduler and the restore drill write.
-- backup_last_success() is the one last-successful-backup source every reader shares: the newest of
-- the server scripts' backup_ok System Log row (0240) and a successful Settings activation run
-- (last_run), so the backup page, the sales-readiness status and the backup_missing alert can never
-- disagree, and an installation that only activated the Settings backup is not alerted as missing
-- one. backup_missing_check() is redefined here to read it (12422 sorts after 0240). The data-reset
-- precondition deliberately stays on the server-scripts row alone (0153: the API role cannot write
-- that row, so a reset can never be unlocked by a forged Settings record).
-- Mirror: db/sql/202701021558_backup_activation.sql (kept identical).

CREATE OR REPLACE FUNCTION backup_activation_json() RETURNS jsonb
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
    'last_run', v -> 'last_run', 'last_restore', v -> 'last_restore',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION backup_activation_runtime_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; j jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'backup.activation';
  j := public.backup_activation_json();
  RETURN (j - 'has_secret' - 'version' - 'updated_at' - 'updated_by')
    || jsonb_build_object('secret_enc', coalesce(v ->> 'secret_enc', ''));
END
$$;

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
  IF p_destination NOT IN ('local', 's3') THEN errs := errs || public.reg_err_item('/destination', 'invalid', 'Local disk or S3.'); END IF;
  IF p_schedule_hour IS NULL OR p_schedule_hour < 0 OR p_schedule_hour > 23 THEN errs := errs || public.reg_err_item('/schedule_hour', 'invalid', 'An hour from 0 to 23.'); END IF;
  IF p_retention IS NULL OR p_retention < 1 OR p_retention > 365 THEN errs := errs || public.reg_err_item('/retention_copies', 'invalid', 'From 1 to 365 copies.'); END IF;
  IF coalesce(p_enabled, false) AND p_destination = 's3' THEN
    IF coalesce(p_endpoint, '') !~ '^https?://[^[:space:]]+$' THEN errs := errs || public.reg_err_item('/endpoint', 'invalid', 'An http(s) endpoint URL.'); END IF;
    IF coalesce(p_bucket, '') !~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$' THEN errs := errs || public.reg_err_item('/bucket', 'invalid', 'A bucket name.'); END IF;
    IF coalesce(p_access_key, '') = '' THEN errs := errs || public.reg_err_item('/access_key', 'required', 'The access key.'); END IF;
    IF secret = '' THEN errs := errs || public.reg_err_item('/secret', 'required', 'The secret key.'); END IF;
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

CREATE OR REPLACE FUNCTION backup_activation_touch(p_kind text, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
-- grant-gate: reviewed internal last-run/last-restore recorder; called only by the API backup
-- service (manual run, scheduler tick, restore drill, the scheduler has no actor), kinds are
-- allow-listed below, EXECUTE is revoked from PUBLIC and granted to sham_app only.
BEGIN
  IF p_kind NOT IN ('last_run', 'last_restore') THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('backup.activation', '{"enabled": false}'::jsonb, 'Activation: backup destination, schedule and retention from Settings (secret sealed).', now())
  ON CONFLICT (key) DO NOTHING;
  UPDATE public.settings SET value = jsonb_set(coalesce(value, '{}'::jsonb), ARRAY[p_kind], p_result)
   WHERE key = 'backup.activation';
  RETURN public.backup_activation_json();
END
$$;

-- The one last-successful-backup source: the newest of the server base backup (the backup_ok
-- System Log row of 0240, written only by infra/backup/db-backup.sh) and the Settings activation
-- backup (a last_run with ok = true, written by backup_activation_touch after a real pg_dump).
-- Returns null when neither ever succeeded. mode/type/repos keep the page's shape for both sources
-- (a Settings run reports mode 'settings', type 'dump', repos its destination).
CREATE OR REPLACE FUNCTION backup_last_success() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT row_to_json(r)::jsonb FROM (
    SELECT at, source, mode, type, repos, location, size_bytes, checksum, system_log_id FROM (
      SELECT l.at AS at, 'infra'::text AS source, coalesce(l.context ->> 'mode', '') AS mode,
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
        -- A Settings run counts as a success only with its proof recorded: the SHA-256
        -- checksum of the dump, a size above zero and the destination it was written to.
        -- An ok flag alone (or a truncated record) never silences the missing-backup alert.
        AND s.value -> 'last_run' ->> 'checksum' ~ '^[0-9a-f]{64}$'
        AND s.value -> 'last_run' ->> 'size_bytes' ~ '^[1-9][0-9]*$'
        AND coalesce(nullif(s.value -> 'last_run' ->> 'destination', ''),
                     nullif(s.value -> 'last_run' ->> 'location', '')) IS NOT NULL
    ) u ORDER BY at DESC, (source = 'infra') DESC LIMIT 1
  ) r
$$;

-- 0240 redefined on the unified source: a successful Settings backup now silences the alert exactly
-- like a server base backup. Same rule, severity, daily dedup and System Log row as 0240; the alert
-- detail names the source of the last success. The data-reset precondition is untouched (see header).
CREATE OR REPLACE FUNCTION backup_missing_check() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ok jsonb; ok_at timestamptz; today text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD'); raised boolean; ttl text; det jsonb;
BEGIN
  ok := public.backup_last_success();
  ok_at := (ok ->> 'at')::timestamptz;
  IF ok_at IS NOT NULL AND ok_at > clock_timestamp() - interval '24 hours' THEN RETURN 0; END IF;
  ttl := CASE WHEN ok_at IS NULL THEN 'No successful backup is recorded'
              ELSE 'No successful backup in the last 24 hours (the last one: ' || to_char(ok_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC)' END;
  det := jsonb_build_object('window_hours', 24, 'last_success_at', ok_at,
    'last_success_system_log_id', (ok ->> 'system_log_id')::bigint,
    'last_success_source', ok ->> 'source', 'type', ok ->> 'type');
  raised := public.sec_alert_raise('backup_missing', 'high', ttl, det, 'backup_missing:' || today);
  IF raised THEN
    PERFORM public.log_system_write('warn', 'backup_check', ttl, det, NULL, NULL);
    RETURN 1;
  END IF;
  RETURN 0;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['backup_activation_json()', 'backup_activation_runtime_json()',
    'admin_save_backup_activation(boolean,text,int,int,text,text,text,text,text,boolean,text,integer)',
    'backup_activation_touch(text,jsonb)', 'backup_last_success()', 'backup_missing_check()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
