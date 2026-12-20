-- 12431_archive_scheduled_run: the scheduled system outlet for the archiving/retention
-- policies (12430), from Settings > Data > Backup.
-- Mirror: db/sql/12431_archive_scheduled_run.sql (kept byte-identical).
--
-- Each policy gains a schedule (schedule_enabled, schedule_hour; both off/03:00 by
-- default, so nothing changes until an admin enables them on the screen). The existing
-- BackupActivationService.tick() scheduler runs every enabled, scheduled policy once a
-- day at or after its hour (catch-up, once-a-day guard in the service), with no admin
-- context and no second engine: the manual door and the scheduled outlet share the one
-- archive_run_core, so the retention floors, the legal hold (including
-- log_legal_hold_active('audit_log')), archive-before-delete, the 5000-row batch, the
-- mail body staying out of the archive and the audit domain staying archive-only are
-- identical on both paths; only the entry gate differs (admin + reason versus the
-- admin-configured schedule). A scheduled failure is recorded in last_run (ok = false)
-- instead of raising, so one domain never stops the others or the daily backup, and a
-- failed run is not retried every minute. The scheduled outcome is written to the
-- system log and last_run on the policy the screen already shows; the manual run keeps
-- its audit row. No secret, no environment variable, no new permission key, no new
-- table: the two columns inherit the 12430 row-level security and revokes.

ALTER TABLE archive_retention_policies
  ADD COLUMN IF NOT EXISTS schedule_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS schedule_hour integer NOT NULL DEFAULT 3
    CHECK (schedule_hour BETWEEN 0 AND 23);

-- plpgsql for the same fresh-order reason as 12430: audit_log_archive (1844) does not exist
-- yet when this file applies on an empty database.
CREATE OR REPLACE FUNCTION archive_policy_json(p_domain text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('domain', t.domain, 'enabled', t.enabled,
    'retention_days', t.retention_days, 'archive_before_delete', t.archive_before_delete,
    'legal_hold', t.legal_hold, 'schedule_enabled', t.schedule_enabled,
    'schedule_hour', t.schedule_hour, 'version', t.version, 'updated_at', t.updated_at,
    'updated_by', t.updated_by, 'last_run', t.last_run,
    'archived_total', CASE WHEN t.domain = 'audit'
      THEN (SELECT count(*) FROM public.audit_log_archive)
      ELSE (SELECT count(*) FROM public.archive_records r WHERE r.domain = t.domain) END)
  FROM public.archive_retention_policies t WHERE t.domain = p_domain);
END $$;

-- The one archiving core both entry gates share. Internal only: EXECUTE is granted to
-- pmis_definer alone below, so no application role can call it directly; the manual
-- door checks admin.settings and a reason first, the scheduled outlet checks the
-- admin-configured schedule first.
CREATE OR REPLACE FUNCTION archive_run_core(p_domain text, p_reason text, p_trigger text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
-- grant-gate: internal core of admin_archive_run (admin.settings + reason checked there)
-- and system_archive_run (the admin-configured schedule checked there); EXECUTE is
-- pmis_definer only, never an application role.
DECLARE cur public.archive_retention_policies; archived bigint := 0; deleted bigint := 0; result jsonb;
BEGIN
  SELECT * INTO cur FROM public.archive_retention_policies WHERE domain = p_domain FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.legal_hold OR (p_domain = 'audit' AND public.log_legal_hold_active('audit_log')) THEN
    PERFORM public.wf_err('legal_hold', jsonb_build_object('detail', 'A legal hold stops archiving for this domain.'));
  END IF;
  IF NOT cur.enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Enable the archiving policy before running it.'));
  END IF;

  IF p_domain = 'notifications' THEN
    WITH due AS (
      SELECT id FROM public.notifications
       WHERE read_at IS NOT NULL AND created_at < now() - make_interval(days => cur.retention_days)
       ORDER BY created_at LIMIT 5000)
    , moved AS (
      INSERT INTO public.archive_records (domain, source_id, payload)
      SELECT 'notifications', n.id::text, to_jsonb(n) FROM public.notifications n JOIN due ON due.id = n.id
       WHERE cur.archive_before_delete
      ON CONFLICT (domain, source_id) DO NOTHING RETURNING 1)
    SELECT count(*) INTO archived FROM moved;
    WITH due AS (
      SELECT id FROM public.notifications
       WHERE read_at IS NOT NULL AND created_at < now() - make_interval(days => cur.retention_days)
       ORDER BY created_at LIMIT 5000)
    DELETE FROM public.notifications n USING due WHERE n.id = due.id;
    GET DIAGNOSTICS deleted = ROW_COUNT;
  ELSIF p_domain = 'mail' THEN
    WITH due AS (
      SELECT id FROM public.mail_outbox
       WHERE status IN ('sent', 'dead', 'logged', 'suppressed')
         AND created_at < now() - make_interval(days => cur.retention_days)
       ORDER BY created_at LIMIT 5000)
    , moved AS (
      INSERT INTO public.archive_records (domain, source_id, payload)
      SELECT 'mail', m.id::text, to_jsonb(m) - 'body_text' FROM public.mail_outbox m JOIN due ON due.id = m.id
       WHERE cur.archive_before_delete
      ON CONFLICT (domain, source_id) DO NOTHING RETURNING 1)
    SELECT count(*) INTO archived FROM moved;
    PERFORM set_config('pmis.log_purge', 'mail_outbox', true);
    WITH due AS (
      SELECT id FROM public.mail_outbox
       WHERE status IN ('sent', 'dead', 'logged', 'suppressed')
         AND created_at < now() - make_interval(days => cur.retention_days)
       ORDER BY created_at LIMIT 5000)
    DELETE FROM public.mail_outbox m USING due WHERE m.id = due.id;
    GET DIAGNOSTICS deleted = ROW_COUNT;
    PERFORM set_config('pmis.log_purge', '', true);
  ELSIF p_domain = 'audit' THEN
    WITH moved AS (
      INSERT INTO public.audit_log_archive (id, "at", actor_id, on_behalf_of, action, entity_type, entity_id,
        site_id, region_id, "before", "after", reason, is_admin_override, ip, user_agent, request_id,
        module_key, session_id, auth_method, mfa, stepup_verified, via, batch_id, batch_row, device, job_name)
      SELECT a.id, a."at", a.actor_id, a.on_behalf_of, a.action, a.entity_type, a.entity_id, a.site_id,
        a.region_id, a."before", a."after", a.reason, a.is_admin_override, a.ip, a.user_agent, a.request_id,
        a.module_key, a.session_id, a.auth_method, a.mfa, a.stepup_verified, a.via, a.batch_id, a.batch_row,
        a.device, a.job_name
      FROM public.audit_log a
      WHERE a."at" < now() - make_interval(days => cur.retention_days)
      ORDER BY a."at" LIMIT 5000
      ON CONFLICT (id) DO NOTHING RETURNING 1)
    SELECT count(*) INTO archived FROM moved;
    deleted := 0;
  END IF;

  result := jsonb_build_object('domain', p_domain, 'archived', archived, 'deleted', deleted,
    'retention_days', cur.retention_days, 'trigger', p_trigger, 'ok', true, 'at', clock_timestamp());
  UPDATE public.archive_retention_policies SET last_run = result WHERE domain = p_domain;
  IF p_trigger = 'manual' THEN
    PERFORM public.log_audit_write('archive_policy_run', 'archive_policy', p_domain, NULL, result, btrim(p_reason));
  ELSE
    PERFORM public.log_system_write('info', 'archive_scheduled',
      'Scheduled archiving ran for ' || p_domain || ': archived ' || archived || ', deleted ' || deleted || '.',
      result, NULL, NULL);
  END IF;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION admin_archive_run(p_domain text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  RETURN public.archive_run_core(p_domain, p_reason, 'manual');
END $$;

-- What the scheduler reads each tick: every policy with its schedule and last run.
-- Read-only, no admin context (the tick has none), no secret in the shape.
CREATE OR REPLACE FUNCTION system_archive_policies() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('domain', t.domain, 'enabled', t.enabled,
      'legal_hold', t.legal_hold, 'schedule_enabled', t.schedule_enabled,
      'schedule_hour', t.schedule_hour, 'last_run', t.last_run) ORDER BY t.domain)
    FROM public.archive_retention_policies t), '[]'::jsonb))
$$;

-- The scheduled outlet: no admin context, because the admin already decided on the
-- screen (enabled + schedule_enabled + hour, version-checked and audited at save).
-- Refuses when the schedule is off; a legal hold or a disabled policy is recorded in
-- last_run as a failed scheduled run instead of raising, so the tick moves on to the
-- next domain and does not retry every minute.
CREATE OR REPLACE FUNCTION system_archive_run(p_domain text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
-- grant-gate: the scheduled outlet of the admin-configured archiving schedule; it runs
-- only a policy an admin enabled and scheduled on the screen, through the same core
-- and legal-hold checks as the manual door. EXECUTE is the application role only
-- (the tick), never PUBLIC.
DECLARE cur public.archive_retention_policies; result jsonb;
BEGIN
  SELECT * INTO cur FROM public.archive_retention_policies WHERE domain = p_domain;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT cur.schedule_enabled THEN
    PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'Scheduled archiving is off for this domain. Enable it in Settings first.'));
  END IF;
  BEGIN
    result := public.archive_run_core(p_domain, 'scheduled archiving', 'scheduled');
  EXCEPTION WHEN OTHERS THEN
    result := jsonb_build_object('domain', p_domain, 'archived', 0, 'deleted', 0,
      'retention_days', cur.retention_days, 'trigger', 'scheduled', 'ok', false,
      'error', SQLERRM, 'at', clock_timestamp());
    UPDATE public.archive_retention_policies SET last_run = result WHERE domain = p_domain;
    PERFORM public.log_system_write('warn', 'archive_scheduled',
      'Scheduled archiving failed for ' || p_domain || ': ' || SQLERRM, result, NULL, NULL);
  END;
  RETURN result;
END $$;

DROP FUNCTION IF EXISTS admin_save_archive_policy(text, boolean, integer, boolean, boolean, text, integer);
CREATE OR REPLACE FUNCTION admin_save_archive_policy(p_domain text, p_enabled boolean,
  p_retention_days integer, p_archive_before_delete boolean, p_legal_hold boolean,
  p_schedule_enabled boolean, p_schedule_hour integer,
  p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.archive_retention_policies; errs jsonb := '[]'::jsonb; before jsonb; floor_days int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.archive_retention_policies WHERE domain = p_domain FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  floor_days := CASE p_domain WHEN 'audit' THEN 365 WHEN 'mail' THEN 7 ELSE 30 END;
  IF p_enabled IS NULL OR p_archive_before_delete IS NULL OR p_legal_hold IS NULL
     OR p_schedule_enabled IS NULL THEN
    errs := errs || public.reg_err_item('/enabled', 'required',
      'enabled, archive_before_delete, legal_hold and schedule_enabled are true or false.');
  END IF;
  IF p_retention_days IS NULL OR p_retention_days < floor_days OR p_retention_days > 3650 THEN
    errs := errs || public.reg_err_item('/retention_days', 'out_of_range',
      'Retention from ' || floor_days || ' to 3650 days for this domain.');
  END IF;
  IF p_schedule_hour IS NULL OR p_schedule_hour < 0 OR p_schedule_hour > 23 THEN
    errs := errs || public.reg_err_item('/schedule_hour', 'out_of_range',
      'Schedule hour from 0 to 23.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.archive_policy_json(p_domain);
  UPDATE public.archive_retention_policies SET enabled = p_enabled, retention_days = p_retention_days,
    archive_before_delete = p_archive_before_delete, legal_hold = p_legal_hold,
    schedule_enabled = p_schedule_enabled, schedule_hour = p_schedule_hour,
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE domain = p_domain;
  PERFORM public.log_audit_write('archive_policy_save', 'archive_policy', p_domain, before,
    public.archive_policy_json(p_domain), btrim(p_reason));
  RETURN public.archive_policy_json(p_domain);
END $$;

CREATE OR REPLACE FUNCTION admin_reset_archive_policy(p_domain text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.archive_retention_policies; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.archive_retention_policies WHERE domain = p_domain FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.archive_policy_json(p_domain);
  UPDATE public.archive_retention_policies SET enabled = false,
    retention_days = CASE p_domain WHEN 'mail' THEN 90 ELSE 365 END,
    archive_before_delete = true, legal_hold = false,
    schedule_enabled = false, schedule_hour = 3,
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE domain = p_domain;
  PERFORM public.log_audit_write('archive_policy_reset', 'archive_policy', p_domain, before,
    public.archive_policy_json(p_domain), btrim(p_reason));
  RETURN public.archive_policy_json(p_domain);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['archive_policy_json(text)', 'archive_run_core(text,text,text)',
    'admin_archive_run(text,text)', 'system_archive_policies()', 'system_archive_run(text)',
    'admin_save_archive_policy(text,boolean,integer,boolean,boolean,boolean,integer,text,integer)',
    'admin_reset_archive_policy(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- The application role reaches the doors and the scheduled outlet, never the core
  -- and never the tables (the 12430 table revokes stand).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_archive_run(text, text), system_archive_policies(),
      system_archive_run(text),
      admin_save_archive_policy(text, boolean, integer, boolean, boolean, boolean, integer, text, integer),
      admin_reset_archive_policy(text, text, integer) TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, SELECT ON archive_retention_policies, archive_records FROM sham_app, pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_archive_run(text, text), system_archive_policies(),
      system_archive_run(text),
      admin_save_archive_policy(text, boolean, integer, boolean, boolean, boolean, integer, text, integer),
      admin_reset_archive_policy(text, text, integer) TO sham_app;
  END IF;
END $$;
