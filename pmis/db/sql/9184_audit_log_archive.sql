-- 9184_audit_log_archive: the Audit Log keeps a live window (default 12 months, set in Settings > Security > Retention); older rows are MOVED to an
-- archive table, never deleted.
--
-- WHAT THIS CHANGES
--   1. audit_log_archive and audit_field_changes_archive: same columns as the live tables plus archived_at. Append-only (the same guard trigger),
--      row-level security enabled with no policy for pmis_app, REVOKE ALL from pmis_app. Read only through the System Admin door log_audit_archive_read.
--   2. The hash chain stays whole. audit_log_chain keeps every entry; log_chain_heads.purged_through moves up exactly as the security log purge does,
--      so log_verify_chain checks the live rows from the anchor. The archive keeps the full rows, so an auditor can still recompute any hash.
--      The two foreign keys that pointed at audit_log (audit_log_chain.audit_id, audit_field_changes.audit_id) are dropped: a chain entry may now outlive
--      its live row (its row is in the archive).
--   3. The append-only guard allows ONE delete path: pmis_definer, inside log_archive_audit_log(), for a row that is already in the archive.
--   4. Setting logs.audit_retention {months}: default 12, from 12 to 120. Shortening needs a recent step-up (same as the other retention settings).
--   5. log_retention_json() also returns audit_log_months. audit_log_years stays 10: the Audit Log (live plus archive) is still kept 10 years.
-- Additive. The one function body replaced is log_retention_json (one more key). The old guard function audit_log_block_mutation is kept (the truncate trigger still uses it); the delete/update triggers on audit_log and audit_field_changes now call the new audit_archive_guard.

-- 1. Archive tables
CREATE TABLE IF NOT EXISTS audit_log_archive (LIKE audit_log INCLUDING DEFAULTS, archived_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE audit_log_archive ALTER COLUMN id DROP DEFAULT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.audit_log_archive'::regclass AND contype = 'p') THEN
    ALTER TABLE audit_log_archive ADD PRIMARY KEY (id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS audit_log_archive_at ON audit_log_archive (at);

CREATE TABLE IF NOT EXISTS audit_field_changes_archive (LIKE audit_field_changes INCLUDING DEFAULTS, archived_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE audit_field_changes_archive ALTER COLUMN id DROP DEFAULT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.audit_field_changes_archive'::regclass AND contype = 'p') THEN
    ALTER TABLE audit_field_changes_archive ADD PRIMARY KEY (id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS audit_field_changes_archive_audit ON audit_field_changes_archive (audit_id);

DROP TRIGGER IF EXISTS audit_log_archive_no_update_delete ON audit_log_archive;
CREATE TRIGGER audit_log_archive_no_update_delete BEFORE UPDATE OR DELETE ON audit_log_archive FOR EACH ROW EXECUTE FUNCTION log_block_mutation();
DROP TRIGGER IF EXISTS audit_log_archive_no_truncate ON audit_log_archive;
CREATE TRIGGER audit_log_archive_no_truncate BEFORE TRUNCATE ON audit_log_archive FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();
DROP TRIGGER IF EXISTS audit_field_changes_archive_no_update_delete ON audit_field_changes_archive;
CREATE TRIGGER audit_field_changes_archive_no_update_delete BEFORE UPDATE OR DELETE ON audit_field_changes_archive FOR EACH ROW EXECUTE FUNCTION log_block_mutation();
DROP TRIGGER IF EXISTS audit_field_changes_archive_no_truncate ON audit_field_changes_archive;
CREATE TRIGGER audit_field_changes_archive_no_truncate BEFORE TRUNCATE ON audit_field_changes_archive FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();

ALTER TABLE audit_log_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log_archive FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_field_changes_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_field_changes_archive FORCE ROW LEVEL SECURITY;

-- 2. A chain entry may outlive its live row
ALTER TABLE audit_log_chain DROP CONSTRAINT IF EXISTS audit_log_chain_audit_id_fkey;
ALTER TABLE audit_field_changes DROP CONSTRAINT IF EXISTS audit_field_changes_audit_id_fkey;

-- 3. The guard of the two live tables: a delete only by the archive job, only for a row already archived
CREATE OR REPLACE FUNCTION audit_archive_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND current_user = 'pmis_definer' AND current_setting('pmis.log_purge', true) = 'audit_log' THEN
    IF TG_TABLE_NAME = 'audit_log' AND EXISTS (SELECT 1 FROM public.audit_log_archive a WHERE a.id = OLD.id) THEN RETURN OLD; END IF;
    IF TG_TABLE_NAME = 'audit_field_changes' AND EXISTS (SELECT 1 FROM public.audit_field_changes_archive a WHERE a.id = OLD.id) THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS audit_log_no_update_delete ON audit_log;
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_archive_guard();
DROP TRIGGER IF EXISTS audit_field_changes_no_update_delete ON audit_field_changes;
CREATE TRIGGER audit_field_changes_no_update_delete BEFORE UPDATE OR DELETE ON audit_field_changes FOR EACH ROW EXECUTE FUNCTION audit_archive_guard();

-- 4. Setting and doors
INSERT INTO settings (key, value, description, updated_at)
VALUES ('logs.audit_retention', '{"months": 12}'::jsonb, 'Months the Audit Log stays in the live table (12 to 120). Older rows move to audit_log_archive, never deleted.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION log_audit_retention_months() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT least(greatest(coalesce((public.log_setting('logs.audit_retention', '{}'::jsonb) ->> 'months')::int, 12), 12), 120)
$$;

CREATE OR REPLACE FUNCTION log_retention_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('system_log_days', coalesce((v ->> 'system_log_days')::int, 365), 'security_log_days', coalesce((v ->> 'security_log_days')::int, 730),
    'audit_log_years', 10, 'audit_log_months', public.log_audit_retention_months(),
    'version', coalesce((v ->> 'version')::int, 1), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'logs.retention'), '{}'::jsonb) AS v) x
  LEFT JOIN public.settings s ON s.key = 'logs.retention'
$$;

CREATE OR REPLACE FUNCTION log_set_audit_retention(p_months integer, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur int; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RAISE EXCEPTION 'retention: admin.settings edit required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason is required.'); END IF;
  IF p_months IS NULL OR p_months < 12 OR p_months > 120 THEN errs := errs || jsonb_build_object('path', '/audit_log_months', 'code', 'out_of_range', 'message', 'From 12 to 120 months.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'logs.audit_retention' FOR UPDATE;
  cur := public.log_audit_retention_months();
  IF p_months = cur THEN RETURN cur; END IF;
  IF p_months < cur AND NOT public.log_actor_stepped_up() THEN PERFORM public.wf_err('step_up_required', '{}'::jsonb); END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('logs.audit_retention', jsonb_build_object('months', p_months), 'Months the Audit Log stays in the live table', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('log_audit_retention_set', 'setting', 'logs.audit_retention', jsonb_build_object('months', cur), jsonb_build_object('months', p_months), p_reason);
  RETURN p_months;
END $$;

-- 5. The archive job. Moves a PREFIX of the audit chain: every row up to the first one younger than the window. Safe to repeat.
CREATE OR REPLACE FUNCTION log_archive_audit_log_before(cutoff timestamptz) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE done bigint; head bigint; upto bigint; n bigint := 0;
BEGIN
  -- grant-gate: reviewed internal function. EXECUTE is granted to pmis_definer only (not pmis_app); it takes no caller input beyond a cut-off, only copies rows to the archive before deleting them, and the guard trigger refuses any delete of a row that is not archived.
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.audit'));
  SELECT purged_through, seq INTO done, head FROM public.log_chain_heads WHERE log = 'audit' FOR UPDATE;
  SELECT coalesce(min(c.seq) - 1, head) INTO upto FROM public.audit_log_chain c JOIN public.audit_log a ON a.id = c.audit_id
  WHERE c.seq > done AND a.at >= cutoff;
  IF upto <= done THEN RETURN 0; END IF;
  INSERT INTO public.audit_log_archive
    SELECT a.*, clock_timestamp() FROM public.audit_log a JOIN public.audit_log_chain c ON c.audit_id = a.id WHERE c.seq > done AND c.seq <= upto
    ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.audit_field_changes_archive
    SELECT f.*, clock_timestamp() FROM public.audit_field_changes f JOIN public.audit_log_chain c ON c.audit_id = f.audit_id WHERE c.seq > done AND c.seq <= upto
    ON CONFLICT (id) DO NOTHING;
  PERFORM set_config('pmis.log_purge', 'audit_log', true);
  DELETE FROM public.audit_field_changes f USING public.audit_log_chain c WHERE c.audit_id = f.audit_id AND c.seq > done AND c.seq <= upto;
  DELETE FROM public.audit_log a USING public.audit_log_chain c WHERE c.audit_id = a.id AND c.seq > done AND c.seq <= upto;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  UPDATE public.log_chain_heads SET purged_through = upto, updated_at = clock_timestamp() WHERE log = 'audit';
  RETURN n;
END $$;

-- The scheduled entry: the window is the setting (never below 12 months). Granted to the application; the helper above only to pmis_definer.
CREATE OR REPLACE FUNCTION log_archive_audit_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: reviewed internal function. The cut-off is fixed to the setting (never below 12 months), the caller passes nothing, and it only moves rows older than the window to the archive (copy first, nothing deleted without a copy). Granted to pmis_app so the daily job can run it.
  -- Door proof: the archive runs from the scheduled job only (a signed job context), never from a person's session.
  IF public.app_ctx_via() IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'audit log archive: runs from the job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.log_archive_audit_log_before(now() - make_interval(months => public.log_audit_retention_months()));
END $$;

-- The archive reader: System Admin only, newest first.
CREATE OR REPLACE FUNCTION log_audit_archive_read(p jsonb, p_limit integer) RETURNS SETOF audit_log_archive
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'audit archive: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY SELECT a.* FROM public.audit_log_archive a
  WHERE (p ->> 'from' IS NULL OR a.at >= (p ->> 'from')::timestamptz) AND (p ->> 'to' IS NULL OR a.at < (p ->> 'to')::timestamptz)
    AND (p ->> 'cursor_id' IS NULL OR a.id < (p ->> 'cursor_id')::bigint)
  ORDER BY a.id DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200);
END $$;

-- 6. Owners and grants. The job and the reader are owned by pmis_definer (BYPASSRLS); nobody else gains a privilege.
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT ON audit_log_archive, audit_field_changes_archive TO pmis_definer;
    GRANT SELECT, DELETE ON audit_log, audit_field_changes TO pmis_definer;
    FOREACH f IN ARRAY ARRAY['log_audit_retention_months()', 'log_set_audit_retention(integer,text)', 'log_archive_audit_log_before(timestamptz)', 'log_archive_audit_log()', 'log_audit_archive_read(jsonb,integer)', 'log_retention_json()'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
      IF f NOT IN ('log_archive_audit_log()', 'log_archive_audit_log_before(timestamptz)') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
      END IF;
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON audit_log_archive, audit_field_changes_archive FROM pmis_app;
    GRANT EXECUTE ON FUNCTION log_archive_audit_log() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON audit_log_archive, audit_field_changes_archive TO pmis_reset_owner;
  END IF;
END $$;

-- 7. Data reset: both archives are KEEP, like the Audit Log. data_reset_plan() is patched in place (anchor as in 9152).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
  IF position('''audit_log_archive''' IN def) = 0 THEN def := replace(def, '''link_triggers''', '''link_triggers'', ''audit_log_archive'''); END IF;
  IF position('''audit_field_changes_archive''' IN def) = 0 THEN def := replace(def, '''link_triggers''', '''link_triggers'', ''audit_field_changes_archive'''); END IF;
  EXECUTE def;
END $$;
