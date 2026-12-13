-- 9184_audit_log_archive: the Audit Log keeps a live window (default 12 months, set in Settings > Security > Retention); older rows are MOVED to the
-- archive table, never deleted. This sits beside migration 1844 (merged first): audit_log_days retention with archive-before-purge, the
-- audit_log_archive table, its append-only triggers, the dropped foreign keys into audit_log, audit_archive_read and the five-argument
-- log_set_retention(system, security, audit, reason, version) all come from 1844 and are NOT recreated here.
--
-- WHAT THIS ADDS ON TOP OF 1844
--   1. audit_field_changes_archive: same columns as audit_field_changes plus archived_at. Append-only, row-level security enabled and forced
--      with no policy for the app roles, REVOKE ALL from sham_app and pmis_app.
--   2. The hash chain stays whole. audit_log_chain keeps every entry; log_chain_heads.purged_through moves up exactly as the 1844 purge does,
--      so log_verify_chain checks the live rows from the anchor. The archive keeps the full rows, so an auditor can still recompute any hash.
--   3. The append-only guard allows ONE delete path: pmis_definer, inside the archive/purge job (pmis.log_purge = 'audit_log'), for a row
--      that is already in the archive. This replaces the 1844 age-only exception with the stricter archive-first proof, so both the 1844
--      purge and this archive job (which copy first, in the same transaction) keep working and nothing unarchived can be deleted.
--   4. Setting logs.audit_retention {months}: default 12, from 12 to 120. Shortening needs a recent step-up (same as the other retention settings).
--   5. log_retention_json() also returns audit_log_months, beside the 1844 audit_log_days. While a legal hold covers the audit log (1844),
--      the archive job moves nothing, exactly like the purge.
-- Additive. The function bodies replaced are log_retention_json (one more key) and the append-only guard (archive-first proof).

-- 1. The field-changes archive (audit_log_archive itself is 1844's)
CREATE TABLE IF NOT EXISTS audit_field_changes_archive (LIKE audit_field_changes INCLUDING DEFAULTS, archived_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE audit_field_changes_archive ALTER COLUMN id DROP DEFAULT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.audit_field_changes_archive'::regclass AND contype = 'p') THEN
    ALTER TABLE audit_field_changes_archive ADD PRIMARY KEY (id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS audit_field_changes_archive_audit ON audit_field_changes_archive (audit_id);

DROP TRIGGER IF EXISTS audit_field_changes_archive_no_update_delete ON audit_field_changes_archive;
CREATE TRIGGER audit_field_changes_archive_no_update_delete BEFORE UPDATE OR DELETE ON audit_field_changes_archive FOR EACH ROW EXECUTE FUNCTION log_block_mutation();
DROP TRIGGER IF EXISTS audit_field_changes_archive_no_truncate ON audit_field_changes_archive;
CREATE TRIGGER audit_field_changes_archive_no_truncate BEFORE TRUNCATE ON audit_field_changes_archive FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();

ALTER TABLE audit_field_changes_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_field_changes_archive FORCE ROW LEVEL SECURITY;

-- 2. The guard of the two live tables: a delete only by the archive/purge job, only for a row already archived.
--    audit_log_block_mutation is the function both the row trigger and the truncate trigger on audit_log call (0002, widened by 1844);
--    it now proves the archive copy instead of the row's age. audit_field_changes gets the same guard.
CREATE OR REPLACE FUNCTION audit_log_block_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND current_user = 'pmis_definer' AND current_setting('pmis.log_purge', true) = 'audit_log' THEN
    IF TG_TABLE_NAME = 'audit_log' AND EXISTS (SELECT 1 FROM public.audit_log_archive a WHERE a.id = OLD.id) THEN RETURN OLD; END IF;
    IF TG_TABLE_NAME = 'audit_field_changes' AND EXISTS (SELECT 1 FROM public.audit_field_changes_archive a WHERE a.id = OLD.id) THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS audit_field_changes_no_update_delete ON audit_field_changes;
CREATE TRIGGER audit_field_changes_no_update_delete BEFORE UPDATE OR DELETE ON audit_field_changes FOR EACH ROW EXECUTE FUNCTION audit_log_block_mutation();

-- 3. Setting and doors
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
    'audit_log_days', coalesce((v ->> 'audit_log_days')::int, 365), 'audit_log_months', public.log_audit_retention_months(),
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

-- 4. The archive job. Moves a PREFIX of the audit chain: every row up to the first one younger than the window. Safe to repeat.
--    The archive insert names its columns exactly as the 1844 purge does, so a later audit_log column cannot break the copy.
CREATE OR REPLACE FUNCTION log_archive_audit_log_before(cutoff timestamptz) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE done bigint; head bigint; upto bigint; n bigint := 0;
BEGIN
  -- grant-gate: reviewed internal function. EXECUTE is granted to pmis_definer only (not pmis_app); it takes no caller input beyond a cut-off, only copies rows to the archive before deleting them, and the guard trigger refuses any delete of a row that is not archived.
  IF public.log_legal_hold_active('audit_log') THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.audit'));
  SELECT purged_through, seq INTO done, head FROM public.log_chain_heads WHERE log = 'audit' FOR UPDATE;
  SELECT coalesce(min(c.seq) - 1, head) INTO upto FROM public.audit_log_chain c JOIN public.audit_log a ON a.id = c.audit_id
  WHERE c.seq > done AND a.at >= cutoff;
  IF upto <= done THEN RETURN 0; END IF;
  INSERT INTO public.audit_log_archive (id, "at", actor_id, on_behalf_of, action, entity_type, entity_id, site_id, region_id, "before", "after", reason,
    is_admin_override, ip, user_agent, request_id, module_key, session_id, auth_method, mfa, stepup_verified, via, batch_id, batch_row, device, job_name)
  SELECT a.id, a."at", a.actor_id, a.on_behalf_of, a.action, a.entity_type, a.entity_id, a.site_id, a.region_id, a."before", a."after", a.reason,
    a.is_admin_override, a.ip, a.user_agent, a.request_id, a.module_key, a.session_id, a.auth_method, a.mfa, a.stepup_verified, a.via, a.batch_id, a.batch_row, a.device, a.job_name
  FROM public.audit_log a JOIN public.audit_log_chain c ON c.audit_id = a.id WHERE c.seq > done AND c.seq <= upto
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

-- 5. Owners and grants. The job is owned by pmis_definer (BYPASSRLS); nobody else gains a privilege.
--    Reading the archive stays with the 1844 audit_archive_read door; no second reader is created here.
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT ON audit_log_archive, audit_field_changes_archive TO pmis_definer;
    GRANT SELECT, DELETE ON audit_log, audit_field_changes TO pmis_definer;
    FOREACH f IN ARRAY ARRAY['log_audit_retention_months()', 'log_set_audit_retention(integer,text)', 'log_archive_audit_log_before(timestamptz)', 'log_archive_audit_log()', 'log_retention_json()'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
      IF f NOT IN ('log_archive_audit_log()', 'log_archive_audit_log_before(timestamptz)') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
      END IF;
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON audit_log_archive, audit_field_changes_archive FROM sham_app, pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION log_archive_audit_log() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON audit_log_archive, audit_field_changes_archive TO pmis_reset_owner;
  END IF;
END $$;

-- 6. Data reset: the field-changes archive is KEEP, like the Audit Log and its archive (1845 put audit_log_archive in the same list).
--    data_reset_plan() is patched in place at the 1845 anchor, idempotently.
DO $$
DECLARE def text; n text := '''data_reset_requests'', ''data_reset_request_files'', ''data_reset_archives''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''audit_field_changes_archive''' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log-list anchor was not found'; END IF;
    EXECUTE replace(def, n, n || ', ''audit_field_changes_archive''');
  END IF;
END $$;
