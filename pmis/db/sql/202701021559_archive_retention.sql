-- 202701021559_archive_retention: unified archiving/retention policy from Settings > Data > Backup.
-- Mirror: db/sql/202701021559_archive_retention.sql (kept byte-identical).
--
-- One policy per domain (notifications, mail, audit): enabled, retention days, archive-before-delete
-- and a legal hold that stops every run. Doors are admin.settings with a reason, version-checked and
-- audited; the dry run counts what is due and changes nothing. A run archives first (when the policy
-- says so) into archive_records, then deletes the source rows in one batch of at most 5000:
-- read notifications and terminal mail events only (mail on the one automation_event_outbox). The audit domain
-- is archive-only here: due rows are copied into the existing audit_log_archive (1844) and the live
-- audit log is never deleted by this door - the signed nightly purge remains its only deleter, and
-- the logs legal hold (log_legal_hold_active) stops the audit run too. Defaults are disabled, so
-- nothing changes until an admin enables a policy in Settings. No secret, no environment variable,
-- no new permission key.

CREATE TABLE IF NOT EXISTS archive_retention_policies (
  domain text PRIMARY KEY CHECK (domain IN ('notifications', 'mail', 'audit')),
  enabled boolean NOT NULL DEFAULT false,
  retention_days integer NOT NULL CHECK (retention_days BETWEEN 7 AND 3650),
  archive_before_delete boolean NOT NULL DEFAULT true,
  legal_hold boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  last_run jsonb
);
INSERT INTO archive_retention_policies (domain, retention_days) VALUES
  ('notifications', 365), ('mail', 90), ('audit', 365)
ON CONFLICT (domain) DO NOTHING;

CREATE TABLE IF NOT EXISTS archive_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  domain text NOT NULL CHECK (domain IN ('notifications', 'mail')),
  source_id text NOT NULL,
  payload jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (domain, source_id)
);
CREATE INDEX IF NOT EXISTS archive_records_domain_at ON archive_records (domain, archived_at DESC);

REVOKE ALL ON archive_retention_policies, archive_records FROM PUBLIC;
ALTER TABLE archive_retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE archive_retention_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE archive_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE archive_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON archive_retention_policies;
CREATE POLICY rls_definer ON archive_retention_policies TO sham_definer, pmis_reset_owner USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rls_definer ON archive_records;
CREATE POLICY rls_definer ON archive_records TO sham_definer, pmis_reset_owner USING (true) WITH CHECK (true);

-- plpgsql, not sql: on a fresh database the migrations apply in lexicographic order, so this
-- file runs before 1844 creates audit_log_archive; a sql body is validated at creation and
-- would fail there, while the plpgsql body resolves when first called, after every migration.
CREATE OR REPLACE FUNCTION archive_policy_json(p_domain text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('domain', t.domain, 'enabled', t.enabled,
    'retention_days', t.retention_days, 'archive_before_delete', t.archive_before_delete,
    'legal_hold', t.legal_hold, 'version', t.version, 'updated_at', t.updated_at,
    'updated_by', t.updated_by, 'last_run', t.last_run,
    'archived_total', CASE WHEN t.domain = 'audit'
      THEN (SELECT count(*) FROM public.audit_log_archive)
      ELSE (SELECT count(*) FROM public.archive_records r WHERE r.domain = t.domain) END)
  FROM public.archive_retention_policies t WHERE t.domain = p_domain);
END $$;

CREATE OR REPLACE FUNCTION admin_archive_policies() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.archive_policy_json(t.domain) ORDER BY t.domain)
    FROM public.archive_retention_policies t), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_save_archive_policy(p_domain text, p_enabled boolean,
  p_retention_days integer, p_archive_before_delete boolean, p_legal_hold boolean,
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
  IF p_enabled IS NULL OR p_archive_before_delete IS NULL OR p_legal_hold IS NULL THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'enabled, archive_before_delete and legal_hold are true or false.');
  END IF;
  IF p_retention_days IS NULL OR p_retention_days < floor_days OR p_retention_days > 3650 THEN
    errs := errs || public.reg_err_item('/retention_days', 'out_of_range',
      'Retention from ' || floor_days || ' to 3650 days for this domain.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.archive_policy_json(p_domain);
  UPDATE public.archive_retention_policies SET enabled = p_enabled, retention_days = p_retention_days,
    archive_before_delete = p_archive_before_delete, legal_hold = p_legal_hold,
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
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE domain = p_domain;
  PERFORM public.log_audit_write('archive_policy_reset', 'archive_policy', p_domain, before,
    public.archive_policy_json(p_domain), btrim(p_reason));
  RETURN public.archive_policy_json(p_domain);
END $$;

-- How many rows are due under the saved policy. Read-only: the screen test never changes anything.
CREATE OR REPLACE FUNCTION archive_due_count(p_domain text, p_days integer) RETURNS bigint
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n bigint := 0;
BEGIN
  IF p_domain = 'notifications' THEN
    SELECT count(*) INTO n FROM public.notifications
     WHERE read_at IS NOT NULL AND created_at < now() - make_interval(days => p_days);
  ELSIF p_domain = 'mail' THEN
    SELECT count(*) INTO n FROM public.automation_event_outbox
     WHERE source = 'mail' AND status IN ('done', 'dead')
       AND created_at < now() - make_interval(days => p_days);
  ELSIF p_domain = 'audit' THEN
    SELECT count(*) INTO n FROM public.audit_log a
     WHERE a."at" < now() - make_interval(days => p_days)
       AND NOT EXISTS (SELECT 1 FROM public.audit_log_archive x WHERE x.id = a.id);
  ELSE
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION admin_archive_dry_run(p_domain text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.archive_retention_policies;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.archive_retention_policies WHERE domain = p_domain;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('domain', p_domain, 'enabled', cur.enabled, 'legal_hold', cur.legal_hold,
    'retention_days', cur.retention_days, 'due', public.archive_due_count(p_domain, cur.retention_days),
    'dry_run', true);
END $$;

CREATE OR REPLACE FUNCTION admin_archive_run(p_domain text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.archive_retention_policies; archived bigint := 0; deleted bigint := 0; result jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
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
      SELECT id FROM public.automation_event_outbox
       WHERE source = 'mail' AND status IN ('done', 'dead')
         AND created_at < now() - make_interval(days => cur.retention_days)
       ORDER BY created_at LIMIT 5000)
    , moved AS (
      INSERT INTO public.archive_records (domain, source_id, payload)
      SELECT 'mail', m.id::text, to_jsonb(m) - 'subject' FROM public.automation_event_outbox m JOIN due ON due.id = m.id
       WHERE cur.archive_before_delete
      ON CONFLICT (domain, source_id) DO NOTHING RETURNING 1)
    SELECT count(*) INTO archived FROM moved;
    WITH due AS (
      SELECT id FROM public.automation_event_outbox
       WHERE source = 'mail' AND status IN ('done', 'dead')
         AND created_at < now() - make_interval(days => cur.retention_days)
       ORDER BY created_at LIMIT 5000)
    DELETE FROM public.automation_event_outbox m USING due WHERE m.id = due.id;
    GET DIAGNOSTICS deleted = ROW_COUNT;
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
    'retention_days', cur.retention_days, 'at', clock_timestamp());
  UPDATE public.archive_retention_policies SET last_run = result WHERE domain = p_domain;
  PERFORM public.log_audit_write('archive_policy_run', 'archive_policy', p_domain, NULL, result, btrim(p_reason));
  RETURN result;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['archive_policy_json(text)', 'admin_archive_policies()',
    'admin_save_archive_policy(text,boolean,integer,boolean,boolean,text,integer)',
    'admin_reset_archive_policy(text,text,integer)', 'archive_due_count(text,integer)',
    'admin_archive_dry_run(text)', 'admin_archive_run(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON archive_retention_policies TO sham_definer;
  GRANT SELECT, INSERT ON archive_records TO sham_definer;
  GRANT SELECT, DELETE ON public.notifications TO sham_definer;
  -- automation_event_outbox is created by 4297/12734, which sort after this file on a fresh
  -- database and make sham_definer the table owner; grant here too when it already exists
  -- (an upgraded database), and never fail the fresh order on its absence.
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    GRANT SELECT, DELETE ON public.automation_event_outbox TO sham_definer;
  END IF;
  GRANT SELECT ON public.audit_log TO sham_definer;
  -- audit_log_archive is created by 1844, which sorts after this file on a fresh database and
  -- itself grants SELECT, INSERT on it to sham_definer; grant here too when it already exists
  -- (an upgraded database), and never fail the fresh order on its absence.
  IF to_regclass('public.audit_log_archive') IS NOT NULL THEN
    GRANT SELECT, INSERT ON public.audit_log_archive TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_archive_policies(),
      admin_save_archive_policy(text, boolean, integer, boolean, boolean, text, integer),
      admin_reset_archive_policy(text, text, integer), admin_archive_dry_run(text),
      admin_archive_run(text, text) TO sham_app;
    REVOKE INSERT, UPDATE, DELETE, SELECT ON archive_retention_policies, archive_records FROM sham_app, sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_archive_policies(),
      admin_save_archive_policy(text, boolean, integer, boolean, boolean, text, integer),
      admin_reset_archive_policy(text, text, integer), admin_archive_dry_run(text),
      admin_archive_run(text, text) TO sham_app;
  END IF;
END $$;

-- Data reset: the policies are configuration (KEEP); archived records are kept with them.
GRANT SELECT, UPDATE ON archive_retention_policies TO pmis_reset_owner;
GRANT SELECT, UPDATE ON archive_records TO pmis_reset_owner;  -- KEEP classification: reset role needs SELECT+UPDATE (0152)
DO $$
DECLARE def text; n text := '''notification_transport_settings'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('archive_retention_policies' IN def) = 0 AND position(n IN def) > 0 THEN
    EXECUTE replace(def, n, n || '''archive_retention_policies'', ''archive_records'', ');
  END IF;
END $$;
