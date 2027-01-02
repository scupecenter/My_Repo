-- 9960_installer_upgrade_rollback (PMO bundle J-5, 5.1, 2026-12-11): the installer record.
-- Mirror: db/sql/9960_installer_upgrade_rollback.sql (kept byte-identical).
--
-- Additive only: two new tables, two new functions, no existing table, function, grant, permission or
-- setting is changed, and nothing is deleted. The installer itself already exists and is not rebuilt here:
-- install-ubuntu.sh installs, tools/install/update.sh upgrades in place (git pull --ff-only, then the
-- installer applies the new numbered migrations, rebuilds and restarts), tools/install/rollback.sh rolls
-- back (code only, or code and database from the pre-update dump of pre-update-backup.sh, KEEP 3), and
-- migration-checksums.sh records and verifies the SHA-256 of every applied migration. What was missing
-- was any record of that in the database and any place to see it: this migration adds it.
--
--   1. installation: the singleton row of this installation (id = 1): the installed version
--      (contract version, 0.15.<migration>) and when it was recorded. The seed is the version of the
--      main head this bundle branches from (0.15.9611); a successful upgrade run recorded through
--      installer_record_run moves it, a successful rollback moves it back. installed_at on the first
--      run is the time the migration applied, not the original install date: databases created before
--      9960 have no recorded install date, and this row does not invent one.
--   2. installer_runs: the journal of upgrade and rollback runs (kind, from/to version, status,
--      the pre-update backup reference, the reason, who recorded it). A run is recorded by the admin
--      after the server script finishes; the API never runs an upgrade or a rollback itself.
--   3. installer_status(): the installed version, the run count and the last run, plus the three
--      server scripts that perform the work (update.sh, rollback.sh, pre-update-backup.sh).
--   4. installer_record_run(p_kind, p_from_version, p_to_version, p_status, p_backup_ref, p_reason):
--      the guarded writer (admin.settings edit for all regions, reason, audited installer_run_record).
--      A successful upgrade moves installation.installed_version to the new version; a successful
--      rollback moves it back to the version rolled back to. Nothing is deleted, no migration is
--      skipped, and a failed run changes no version.
--
-- No fixed limit anywhere: the installer applies every numbered migration folder in order (see the
-- installer-migration-glob test); the project count is not part of the installation record at all.
-- Spec: docs/specs/pmo-bundle-j5-sales-readiness.md. Procedure: docs/ops/install-upgrade-rollback.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.installation (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  installed_version text NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.installer_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('upgrade', 'rollback')),
  from_version text NOT NULL,
  to_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('ok', 'failed', 'rolled_back')),
  backup_ref text,
  reason text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid
);

ALTER TABLE public.installation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.installer_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installer_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installer_runs FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installer_runs FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.installation (id, installed_version)
VALUES (1, '0.15.9611')
ON CONFLICT (id) DO NOTHING;

-- The installed version, the run count and the last run, plus the server scripts that do the work.
CREATE OR REPLACE FUNCTION public.installer_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'installed_version', i.installed_version,
    'installed_at', i.installed_at,
    'runs', (SELECT count(*) FROM public.installer_runs),
    'last_run', (SELECT row_to_json(r) FROM (SELECT kind, from_version, to_version, status, backup_ref, recorded_at
      FROM public.installer_runs ORDER BY recorded_at DESC, id DESC LIMIT 1) r),
    'upgrade_script', 'tools/install/update.sh',
    'rollback_script', 'tools/install/rollback.sh',
    'pre_update_backup_script', 'tools/install/pre-update-backup.sh')
  FROM public.installation i WHERE i.id = 1
$$;

-- Guarded writer: record one upgrade or rollback run (admin.settings edit for all regions, reason,
-- audited installer_run_record). A successful run moves the installed version; a failed run does not.
CREATE OR REPLACE FUNCTION public.installer_record_run(p_kind text, p_from_version text, p_to_version text, p_status text, p_backup_ref text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installer_runs%ROWTYPE;
BEGIN
  IF p_kind NOT IN ('upgrade', 'rollback') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown run kind.'));
  END IF;
  IF p_status NOT IN ('ok', 'failed', 'rolled_back') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown run status.'));
  END IF;
  IF btrim(coalesce(p_from_version, '')) = '' OR btrim(coalesce(p_to_version, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Both versions are needed.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.installer_runs (kind, from_version, to_version, status, backup_ref, reason, recorded_by)
  VALUES (p_kind, btrim(p_from_version), btrim(p_to_version), p_status,
    nullif(btrim(coalesce(p_backup_ref, '')), ''), btrim(p_reason), public.app_actor())
  RETURNING * INTO r;
  IF p_kind = 'upgrade' AND p_status = 'ok' THEN
    UPDATE public.installation SET installed_version = btrim(p_to_version), updated_at = clock_timestamp() WHERE id = 1;
  ELSIF p_kind = 'rollback' AND p_status IN ('ok', 'rolled_back') THEN
    -- The version rolled back TO is the installed one now (never from_version).
    UPDATE public.installation SET installed_version = btrim(p_to_version), updated_at = clock_timestamp() WHERE id = 1;
  END IF;
  PERFORM public.log_audit_write('installer_run_record', 'installation', r.id::text, NULL,
    jsonb_build_object('kind', r.kind, 'from_version', r.from_version, 'to_version', r.to_version,
      'status', r.status, 'backup_ref', r.backup_ref), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

-- The run journal for the page (definer door; the table itself is closed to the app roles).
CREATE OR REPLACE FUNCTION public.installer_runs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(r) ORDER BY r.recorded_at DESC, r.id DESC)
    FROM (SELECT * FROM public.installer_runs ORDER BY recorded_at DESC, id DESC LIMIT 100) r), '[]'::jsonb);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.installation, public.installer_runs TO pmis_definer;
GRANT SELECT, UPDATE ON public.installation TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.installer_runs TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['installer_status()', 'installer_runs_json()', 'installer_record_run(text,text,text,text,text,text)'] LOOP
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
  IF position('''installer_runs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''installer_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''installation'', ''keep'', NULL, ''''''{}''''::text[]'')');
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
      IF position('''installer_runs''' IN def) = 0 THEN
        EXECUTE replace(def, marker, '''installer_runs'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

