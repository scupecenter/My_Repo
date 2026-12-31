-- 202612312303_con14_storage_backup_destinations (CON-14): file storage,
-- malware scan and backup destinations set by an admin in Settings, never
-- environment only. Keys are sealed (secret_enc only, never returned);
-- activation requires a passed Test under 24h; storage cut-over state tracks
-- the background copy + checksum verification; backup carries encryption key
-- id, schedule, retention lock, Test and last restore test; the host agent
-- reads its target through a one-time token (hash only, single use, expiry).
-- Mirror: db/sql/202612312303_con14_storage_backup_destinations.sql.
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.storage_destinations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('storage','backup','scan')),
  driver text NOT NULL CHECK (driver IN ('local','s3','sftp','clamd')),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret_enc text,
  encryption_key_id text,
  schedule text CHECK (schedule IS NULL OR schedule IN ('daily','weekly')),
  retention_lock_days int CHECK (retention_lock_days IS NULL OR retention_lock_days >= 0),
  is_active boolean NOT NULL DEFAULT false,
  last_test_at timestamptz, last_test_status text,
  last_restore_test_at timestamptz, last_restore_test_status text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'storage' AND driver IN ('local','s3'))
      OR (kind = 'backup' AND driver IN ('s3','sftp'))
      OR (kind = 'scan' AND driver = 'clamd')));
CREATE UNIQUE INDEX IF NOT EXISTS storage_destinations_one_active
  ON public.storage_destinations (kind) WHERE is_active;

CREATE TABLE IF NOT EXISTS public.storage_cutover_state (
  destination_id uuid PRIMARY KEY REFERENCES public.storage_destinations(id) ON DELETE CASCADE,
  total_objects bigint NOT NULL DEFAULT 0, copied_objects bigint NOT NULL DEFAULT 0,
  checksum_mismatches bigint NOT NULL DEFAULT 0, failed_objects bigint NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'copying' CHECK (state IN ('copying','verifying','ready','cut_over','failed')),
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS public.host_agent_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  destination_id uuid NOT NULL REFERENCES public.storage_destinations(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL, used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['storage_destinations','storage_cutover_state','host_agent_tokens'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.storage_destination_row(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'kind', d.kind, 'driver', d.driver,
    'name', d.name, 'config', d.config, 'has_secret', d.secret_enc IS NOT NULL,
    'encryption_key_id', d.encryption_key_id, 'schedule', d.schedule,
    'retention_lock_days', d.retention_lock_days, 'is_active', d.is_active,
    'last_test_at', d.last_test_at, 'last_test_status', d.last_test_status,
    'last_restore_test_at', d.last_restore_test_at,
    'last_restore_test_status', d.last_restore_test_status,
    'cutover', (SELECT jsonb_build_object('total_objects', c.total_objects,
        'copied_objects', c.copied_objects, 'checksum_mismatches', c.checksum_mismatches,
        'failed_objects', c.failed_objects, 'state', c.state)
      FROM public.storage_cutover_state c WHERE c.destination_id = d.id))
  FROM public.storage_destinations d WHERE d.id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.storage_destinations_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings read door; secrets never returned.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.storage_destination_row(id) ORDER BY kind, name)
    FROM public.storage_destinations), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.storage_destination_save(p jsonb, p_secret_enc text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings door; secret arrives sealed, never plaintext.
DECLARE v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p -> 'config' ?| ARRAY['secret_key','secret','password','private_key'] THEN
    RAISE EXCEPTION 'secrets are sealed in the vault, not stored in config'
      USING ERRCODE = 'validation_failed';
  END IF;
  IF (p ->> 'kind') = 'backup' AND coalesce(p ->> 'encryption_key_id', '') = '' THEN
    RAISE EXCEPTION 'encryption_key_id is required for backup' USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.storage_destinations
    (id, kind, driver, name, config, secret_enc, encryption_key_id, schedule, retention_lock_days)
  VALUES (coalesce(v_id, gen_random_uuid()), p ->> 'kind', p ->> 'driver', p ->> 'name',
    coalesce(p -> 'config', '{}'::jsonb), p_secret_enc, p ->> 'encryption_key_id',
    p ->> 'schedule', nullif(p ->> 'retention_lock_days', '')::int)
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, driver = EXCLUDED.driver,
    name = EXCLUDED.name, config = EXCLUDED.config,
    secret_enc = coalesce(EXCLUDED.secret_enc, public.storage_destinations.secret_enc),
    encryption_key_id = EXCLUDED.encryption_key_id, schedule = EXCLUDED.schedule,
    retention_lock_days = EXCLUDED.retention_lock_days, updated_at = now(),
    last_test_status = NULL, last_test_at = NULL
  RETURNING id INTO v_id;
  PERFORM public.log_audit_write('storage_destination_saved', 'storage_destination',
    v_id::text, NULL, public.storage_destination_row(v_id), p_reason);
  RETURN public.storage_destination_row(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.storage_destination_test_record(
  p_id uuid, p_status text, p_restore boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings Test door.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_restore THEN
    UPDATE public.storage_destinations SET last_restore_test_at = now(),
      last_restore_test_status = p_status, updated_at = now() WHERE id = p_id;
  ELSE
    UPDATE public.storage_destinations SET last_test_at = now(),
      last_test_status = p_status, updated_at = now() WHERE id = p_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'destination not found' USING ERRCODE = 'not_found'; END IF;
  RETURN public.storage_destination_row(p_id);
END $$;

-- Activate: passed Test under 24h; for storage, cut-over copy must be ready
-- (complete + checksum-clean) unless it is the first active destination.
CREATE OR REPLACE FUNCTION public.storage_destination_activate(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings activation door.
DECLARE d public.storage_destinations%ROWTYPE; c public.storage_cutover_state%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO d FROM public.storage_destinations WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'destination not found' USING ERRCODE = 'not_found'; END IF;
  IF d.last_test_status IS DISTINCT FROM 'ok'
     OR d.last_test_at IS NULL OR d.last_test_at < now() - interval '24 hours' THEN
    RAISE EXCEPTION 'a passed Test under 24 hours old is required before Activate'
      USING ERRCODE = 'validation_failed';
  END IF;
  IF d.kind = 'storage' AND EXISTS (SELECT 1 FROM public.storage_destinations
       WHERE kind = 'storage' AND is_active AND id <> p_id) THEN
    SELECT * INTO c FROM public.storage_cutover_state WHERE destination_id = p_id;
    IF NOT FOUND OR c.copied_objects < c.total_objects
       OR c.checksum_mismatches > 0 OR c.failed_objects > 0 THEN
      RAISE EXCEPTION 'background copy with checksum verification must finish before cut-over'
        USING ERRCODE = 'validation_failed';
    END IF;
    UPDATE public.storage_cutover_state SET state = 'cut_over', updated_at = now()
     WHERE destination_id = p_id;
  END IF;
  UPDATE public.storage_destinations SET is_active = false, updated_at = now()
   WHERE kind = d.kind AND is_active;
  UPDATE public.storage_destinations SET is_active = true, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('storage_destination_activated', 'storage_destination',
    p_id::text, NULL, public.storage_destination_row(p_id), p_reason);
  RETURN public.storage_destination_row(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.storage_cutover_progress(
  p_id uuid, p_total bigint, p_copied bigint, p_mismatch bigint, p_failed bigint, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin/background copy progress door.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.storage_cutover_state
    (destination_id, total_objects, copied_objects, checksum_mismatches, failed_objects, state)
  VALUES (p_id, p_total, p_copied, p_mismatch, p_failed,
    CASE WHEN p_copied >= p_total AND p_mismatch = 0 AND p_failed = 0 THEN 'ready'
         WHEN p_failed > 0 THEN 'failed' ELSE 'copying' END)
  ON CONFLICT (destination_id) DO UPDATE SET total_objects = EXCLUDED.total_objects,
    copied_objects = EXCLUDED.copied_objects, checksum_mismatches = EXCLUDED.checksum_mismatches,
    failed_objects = EXCLUDED.failed_objects, state = EXCLUDED.state, updated_at = now();
  RETURN public.storage_destination_row(p_id);
END $$;

-- Host agent one-time token: only the hash is stored; consume is single-use.
CREATE OR REPLACE FUNCTION public.host_agent_token_issue(
  p_id uuid, p_token_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings door; the token itself is shown once by the API.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.host_agent_tokens (token_hash, destination_id, expires_at)
  VALUES (p_token_hash, p_id, now() + interval '15 minutes');
  RETURN jsonb_build_object('destination_id', p_id, 'expires_in_minutes', 15);
END $$;

CREATE OR REPLACE FUNCTION public.host_agent_token_consume(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: host-agent door; proof is the one-time token hash itself.
DECLARE v_id uuid;
BEGIN
  UPDATE public.host_agent_tokens SET used_at = now()
   WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
  RETURNING destination_id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'one-time token is invalid, expired or already used'
      USING ERRCODE = 'validation_failed';
  END IF;
  RETURN public.storage_destination_row(v_id);
END $$;

-- Active storage destination for ProtectedStorage (config + sealed secret ref;
-- the API decrypts in memory only, the secret is never returned to a screen).
CREATE OR REPLACE FUNCTION public.storage_destination_active(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal storage engine read door.
DECLARE d public.storage_destinations%ROWTYPE;
BEGIN
  SELECT * INTO d FROM public.storage_destinations WHERE kind = p_kind AND is_active;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', d.id, 'kind', d.kind, 'driver', d.driver,
    'config', d.config, 'secret_enc', d.secret_enc,
    'encryption_key_id', d.encryption_key_id);
END $$;

-- Backup/restore-test jobs seeded OFF until an admin activates a destination.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('storage_cutover_copy','Storage background copy','النسخ الخلفي للتخزين','minutes',false),
      ('backup_destination_run','Backup to destination','النسخ الاحتياطي إلى الوجهة','daily',false),
      ('backup_restore_test','Backup restore test','اختبار استعادة النسخ الاحتياطي','weekly',false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'storage_destination_row(uuid)','storage_destinations_json()',
    'storage_destination_save(jsonb,text,text)',
    'storage_destination_test_record(uuid,text,boolean,text)',
    'storage_destination_activate(uuid,text)',
    'storage_cutover_progress(uuid,bigint,bigint,bigint,bigint,text)',
    'host_agent_token_issue(uuid,text,text)','host_agent_token_consume(text)',
    'storage_destination_active(text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
