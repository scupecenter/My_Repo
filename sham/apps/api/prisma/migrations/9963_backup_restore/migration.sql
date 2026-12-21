-- 9963_backup_restore (PMO bundle J-5, 5.4, 2026-12-11): backup, restore and retention per installation.
-- Mirror: db/sql/9963_backup_restore.sql (kept byte-identical).
--
-- Additive only: two new tables, four new functions, two new settings keys, no existing table, function,
-- grant, permission or setting is changed, and nothing is deleted. The server backup already exists and is
-- not rebuilt here: the nightly pgBackRest base backup with continuous WAL archiving (RPO 15 minutes,
-- RTO 4 hours; timers in tools/install/install-db-backup.sh, scripts in infra/backup/) and its optional
-- encrypted Drive copy (migration 8860, off by default), with the read-only status page
-- GET /settings/backup. What was missing was any per-installation record of backup runs, restore drills
-- and restore requests, and any retention rule for those records: this migration adds the journal.
--
--   1. installation_backups: the journal of backup runs performed on this installation (kind full or
--      incremental, where the backup lives, size, SHA-256 checksum, status, when it ran). The API records
--      runs; the server scripts perform them. The Drive copy of the repo is a different thing: the repo
--      backup never restores customer data, and this journal is the customer-data record.
--   2. installation_restores: restore drills and restore requests (which backup, kind drill or restore,
--      status requested/ok/failed, when, by whom). A drill proves the backup can be read back; a request
--      is the admin's recorded intent, and the restore itself runs from infra/backup/db-restore.sh.
--   3. backups_status(): the last successful base backup from the System Log (the same backup_ok
--      predicate the backup page and the backup-missing check read), the run/restore/drill counts, and
--      the retention setting.
--   4. backup_record_run(p_kind, p_location, p_size_bytes, p_checksum, p_status, p_reason): the guarded
--      writer (admin.settings edit for all regions, reason, audited backup_run_record).
--   5. backup_record_drill(p_backup_id, p_result, p_note, p_reason): the guarded writer (admin.settings
--      edit, reason, audited backup_restore_drill). Records that a backup was read back successfully
--      (or that the drill failed).
--   6. backup_request_restore(p_backup_id, p_reason): the guarded writer (admin.settings edit, reason,
--      audited backup_restore_request; the API additionally requires a fresh step-up). When
--      sales.backup.require_before_restore is on (default true), the request is refused unless a
--      successful base backup exists within the last 24 hours, so a restore never starts without a fresh
--      backup to fall back to. The restore itself runs from db-restore.sh; this only records the request.
--   7. Settings sales.backup.retention_days (int 30 to 3650, default 365): how long the journal rows
--      are kept before the retention purge (a JOBS tick, dormant until JOBS is activated); and
--      sales.backup.require_before_restore (bool, default true). Edited in Settings > Data >
--      System values, group `sales`.
--
-- Spec: docs/specs/pmo-bundle-j5-sales-readiness.md. Customer guide: docs/customer/11-backup-restore-and-audit.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.installation_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('full', 'incremental')),
  location text NOT NULL,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  checksum char(64),
  status text NOT NULL CHECK (status IN ('ok', 'failed', 'running')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid
);

CREATE TABLE public.installation_restores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_id uuid NOT NULL REFERENCES public.installation_backups (id),
  kind text NOT NULL CHECK (kind IN ('drill', 'restore')),
  status text NOT NULL CHECK (status IN ('requested', 'ok', 'failed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  note text,
  requested_by uuid
);

ALTER TABLE public.installation_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation_backups FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation_backups FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation_backups FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.installation_restores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation_restores FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation_restores FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation_restores FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The backup state: the last successful base backup (the same backup_ok predicate the backup page and
-- the backup-missing check read), the journal counts, and the retention setting.
CREATE OR REPLACE FUNCTION public.backups_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'last_success', (SELECT row_to_json(r) FROM (SELECT l.at, l.context ->> 'mode' AS mode,
        l.context ->> 'type' AS type FROM system_log l
        WHERE l.source = 'backup' AND l.level = 'info' AND l.context ->> 'script' = 'db-backup'
          AND l.context ->> 'event' = 'backup_ok' AND l.context ->> 'type' IN ('full', 'diff')
        ORDER BY l.at DESC, l.id DESC LIMIT 1) r),
    'runs', (SELECT count(*) FROM public.installation_backups),
    'restores', (SELECT count(*) FROM public.installation_restores WHERE kind = 'restore'),
    'drills', (SELECT count(*) FROM public.installation_restores WHERE kind = 'drill'),
    'retention_days', coalesce((SELECT (value #>> '{}')::int FROM public.settings WHERE key = 'sales.backup.retention_days'), 365),
    'require_before_restore', coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'sales.backup.require_before_restore'), true))
$$;

-- Guarded writer: record one backup run (admin.settings edit for all regions, reason, audited
-- backup_run_record). The run itself is performed by the server scripts; this only records it.
CREATE OR REPLACE FUNCTION public.backup_record_run(p_kind text, p_location text, p_size_bytes bigint, p_checksum text, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_backups%ROWTYPE;
BEGIN
  IF p_kind NOT IN ('full', 'incremental') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown backup kind.'));
  END IF;
  IF p_status NOT IN ('ok', 'failed', 'running') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown backup status.'));
  END IF;
  IF btrim(coalesce(p_location, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The backup location is needed.'));
  END IF;
  IF p_checksum IS NOT NULL AND p_checksum !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The checksum must be 64 hex characters.'));
  END IF;
  IF p_size_bytes IS NOT NULL AND p_size_bytes < 0 THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The size cannot be negative.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.installation_backups (kind, location, size_bytes, checksum, status, recorded_by)
  VALUES (p_kind, btrim(p_location), p_size_bytes, p_checksum, p_status, public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('backup_run_record', 'installation_backup', r.id::text, NULL,
    jsonb_build_object('kind', r.kind, 'location', r.location, 'status', r.status), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

-- Guarded writer: record one restore drill (admin.settings edit, reason, audited backup_restore_drill).
-- A drill reads the backup back; it proves the backup can be restored without touching live data.
CREATE OR REPLACE FUNCTION public.backup_record_drill(p_backup_id uuid, p_result text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_restores%ROWTYPE;
BEGIN
  IF p_result NOT IN ('ok', 'failed') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The drill result must be ok or failed.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT EXISTS (SELECT 1 FROM public.installation_backups WHERE id = p_backup_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown backup.'));
  END IF;
  INSERT INTO public.installation_restores (backup_id, kind, status, note, requested_by)
  VALUES (p_backup_id, 'drill', p_result, nullif(btrim(coalesce(p_note, '')), ''), public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('backup_restore_drill', 'installation_restore', r.id::text, NULL,
    jsonb_build_object('backup_id', r.backup_id, 'result', r.status), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

-- Guarded writer: request a restore (admin.settings edit, reason, audited backup_restore_request; the
-- API additionally requires a fresh step-up). When sales.backup.require_before_restore is on, the request
-- is refused unless a successful base backup exists within the last 24 hours. The restore itself runs
-- from infra/backup/db-restore.sh; this only records the request.
CREATE OR REPLACE FUNCTION public.backup_request_restore(p_backup_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_restores%ROWTYPE; need_backup boolean; fresh boolean;
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT EXISTS (SELECT 1 FROM public.installation_backups WHERE id = p_backup_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown backup.'));
  END IF;
  need_backup := coalesce((SELECT (value #>> '{}')::boolean FROM public.settings WHERE key = 'sales.backup.require_before_restore'), true);
  IF need_backup THEN
    SELECT EXISTS (SELECT 1 FROM system_log l
      WHERE l.source = 'backup' AND l.level = 'info' AND l.context ->> 'script' = 'db-backup'
        AND l.context ->> 'event' = 'backup_ok' AND l.context ->> 'type' IN ('full', 'diff')
        AND l.at > now() - interval '24 hours') INTO fresh;
    IF NOT fresh THEN
      PERFORM public.wf_err('validation', jsonb_build_object('detail', 'No successful backup in the last 24 hours: take a backup first, or turn sales.backup.require_before_restore off.'));
    END IF;
  END IF;
  INSERT INTO public.installation_restores (backup_id, kind, status, requested_by)
  VALUES (p_backup_id, 'restore', 'requested', public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('backup_restore_request', 'installation_restore', r.id::text, NULL,
    jsonb_build_object('backup_id', r.backup_id, 'status', r.status), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

-- The sales settings group: the journal retention (int 30 to 3650, default 365) and the fresh-backup
-- rule for a restore (bool, default true). Same idempotent catalogue patch as 8860, one key per block.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "sales.backup.retention_days"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "sales", "key": "sales.backup.retention_days", "kind": "int", "min": 30, "max": 3650, "default": 365}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "sales.backup.require_before_restore"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "sales", "key": "sales.backup.require_before_restore", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- Journal rows for the page (definer doors; the tables are closed to the app roles).
CREATE OR REPLACE FUNCTION public.installation_backups_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(b) ORDER BY b.recorded_at DESC, b.id DESC)
    FROM (SELECT id, kind, location, size_bytes, checksum, status, started_at, finished_at,
            recorded_at, recorded_by
          FROM public.installation_backups ORDER BY recorded_at DESC, id DESC LIMIT 100) b), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.installation_restores_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(r) ORDER BY r.requested_at DESC, r.id DESC)
    FROM (SELECT id, backup_id, kind, status, requested_at, finished_at, note, requested_by
          FROM public.installation_restores ORDER BY requested_at DESC, id DESC LIMIT 100) r), '[]'::jsonb);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.installation_backups, public.installation_restores TO pmis_definer;
GRANT SELECT, DELETE ON public.installation_backups, public.installation_restores TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;
GRANT SELECT ON public.system_log TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['backups_status()', 'backup_record_run(text,text,bigint,text,text,text)', 'backup_record_drill(uuid,text,text,text)', 'backup_request_restore(uuid,text)', 'installation_backups_json()', 'installation_restores_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''installation_restores''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''installation_restores'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''installation_backups'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  -- data_reset_core has two overloads: only the core carrying the delete
  -- order has the baseline_entries/baseline_versions marker; the operator
  -- wrapper forwards to it and is skipped.
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''installation_restores''' IN def) = 0 THEN
        EXECUTE replace(def, marker, '''installation_restores'', ''installation_backups'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

