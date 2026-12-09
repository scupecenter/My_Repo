-- 5085: audit_log retention. The audit log keeps 365 days by default (logs.retention.audit_log_days, floor 365, configurable in
-- Settings exactly like the other two logs). The nightly purge follows the security-log precedent: chain-aware prefix purge under
-- the advisory lock, purged_through bumped, log_verify_chain resumes after it. Export before purge: the expired prefix lands in
-- audit_log_archive first, in the same transaction. The archive is append-only, RLS on with no app policy, written only by the
-- purge (definer), and read by a System Admin through audit_archive_read; no new permission key. The 001 stance ("never purged,
-- 10 years") is superseded; a file export from the archive rides on top separately.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The archive: the audit_log columns plus when the row was archived
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.audit_log_archive (
  id                bigint PRIMARY KEY,
  "at"              timestamptz(6) NOT NULL,
  actor_id          uuid,
  on_behalf_of      uuid,
  action            text NOT NULL,
  entity_type       text NOT NULL,
  entity_id         text,
  site_id           uuid,
  region_id         integer,
  "before"          jsonb,
  "after"           jsonb,
  reason            text,
  is_admin_override boolean NOT NULL DEFAULT false,
  ip                text,
  user_agent        text,
  request_id        text,
  module_key        text,
  session_id        uuid,
  auth_method       text,
  mfa               boolean,
  stepup_verified   boolean,
  via               text,
  batch_id          uuid,
  batch_row         uuid,
  device            jsonb,
  job_name          text,
  archived_at       timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX audit_log_archive_at_id ON public.audit_log_archive ("at" DESC, id DESC);
CREATE INDEX audit_log_archive_action_at ON public.audit_log_archive (action, "at");

-- RLS on and forced; the definer policy admits only the door owner: no direct path; the definer reader is the only door.
ALTER TABLE public.audit_log_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log_archive FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_log_archive_definer ON public.audit_log_archive;
CREATE POLICY audit_log_archive_definer ON public.audit_log_archive TO pmis_definer USING (true) WITH CHECK (true);

-- Append-only; unlike the live log the archive has no purge of its own.
CREATE OR REPLACE FUNCTION public.audit_archive_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log_archive is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_archive_no_update_delete
  BEFORE UPDATE OR DELETE ON public.audit_log_archive
  FOR EACH ROW EXECUTE FUNCTION public.audit_archive_block_mutation();
CREATE TRIGGER audit_archive_no_truncate
  BEFORE TRUNCATE ON public.audit_log_archive
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_archive_block_mutation();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.audit_log_archive FROM pmis_app;
  END IF;
END $$;

-- data reset: KEEP as a log table (append-only), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''audit_log_archive''' IN def) = 0 THEN
    IF position('''audit_field_changes''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the audit_field_changes anchor was not found'; END IF;
    EXECUTE replace(def, '''audit_field_changes''', '''audit_field_changes'', ''audit_log_archive''');
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.audit_log_archive TO pmis_reset_owner;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The 001 guard gains the keyed purge exception, mirroring the 044 guard of the other two logs
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_log_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND TG_LEVEL = 'ROW' AND current_user = 'pmis_definer' AND current_setting('pmis.log_purge', true) = 'audit_log'
     AND OLD."at" < now() - interval '365 days' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Retention: audit_log_days replaces the fixed ten years (default and floor 365)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_retention_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'log_retention_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object('system_log_days', coalesce((v ->> 'system_log_days')::int, 365), 'security_log_days', coalesce((v ->> 'security_log_days')::int, 730),
    'audit_log_days', coalesce((v ->> 'audit_log_days')::int, 365), 'version', coalesce((v ->> 'version')::int, 1), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'logs.retention'), '{}'::jsonb) AS v) x
  LEFT JOIN public.settings s ON s.key = 'logs.retention'
  );
END $$;

DROP FUNCTION public.log_set_retention(integer, integer, text, integer);
CREATE OR REPLACE FUNCTION public.log_set_retention(p_system integer, p_security integer, p_audit integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; reduced boolean; nv int; aid bigint;
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RAISE EXCEPTION 'retention: admin.settings edit required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason is required.'); END IF;
  IF p_system IS NULL OR p_system < 90 OR p_system > 3650 THEN errs := errs || jsonb_build_object('path', '/system_log_days', 'code', 'out_of_range', 'message', 'From 90 to 3650 days.'); END IF;
  IF p_security IS NULL OR p_security < 365 OR p_security > 3650 THEN errs := errs || jsonb_build_object('path', '/security_log_days', 'code', 'out_of_range', 'message', 'From 365 to 3650 days.'); END IF;
  IF p_audit IS NULL OR p_audit < 365 OR p_audit > 3650 THEN errs := errs || jsonb_build_object('path', '/audit_log_days', 'code', 'out_of_range', 'message', 'From 365 to 3650 days.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'logs.retention' FOR UPDATE;
  cur := public.log_retention_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The retention changed since you read it.')); END IF;
  reduced := p_system < (cur ->> 'system_log_days')::int OR p_security < (cur ->> 'security_log_days')::int OR p_audit < (cur ->> 'audit_log_days')::int;
  IF reduced AND NOT public.log_actor_stepped_up() THEN PERFORM public.wf_err('step_up_required', '{}'::jsonb); END IF;
  nv := (cur ->> 'version')::int + 1;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('logs.retention', jsonb_build_object('system_log_days', p_system, 'security_log_days', p_security, 'audit_log_days', p_audit, 'version', nv), 'Log retention', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  aid := public.log_audit_write(CASE WHEN reduced THEN 'log_retention_reduced' ELSE 'log_retention_set' END, 'setting', 'logs.retention',
    jsonb_build_object('system_log_days', (cur ->> 'system_log_days')::int, 'security_log_days', (cur ->> 'security_log_days')::int, 'audit_log_days', (cur ->> 'audit_log_days')::int, 'version', (cur ->> 'version')::int),
    jsonb_build_object('system_log_days', p_system, 'security_log_days', p_security, 'audit_log_days', p_audit, 'version', nv), p_reason);
  IF reduced THEN
    PERFORM public.sec_alert_raise('retention_reduced', 'critical', 'Log retention was reduced',
      jsonb_build_object('audit_id', aid, 'before', cur - 'updated_at' - 'updated_by', 'after', jsonb_build_object('system_log_days', p_system, 'security_log_days', p_security, 'audit_log_days', p_audit), 'reason', p_reason),
      'retention_reduced:' || aid::text, public.app_actor(), public.log_ctx_inet('ip'));
  END IF;
  RETURN public.log_retention_json();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3b. The purge deletes audit_log rows, so the two child tables stop referencing them (the security_log_chain precedent has no
-- foreign key either). audit_log_chain and audit_field_changes rows are kept: the hash chain stays whole and verifiable, and the
-- field-level history stays queryable after the parent row moves to the archive.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.audit_log_chain DROP CONSTRAINT IF EXISTS audit_log_chain_audit_id_fkey;
ALTER TABLE public.audit_field_changes DROP CONSTRAINT IF EXISTS audit_field_changes_audit_id_fkey;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The purge: archive the expired prefix, then delete it, chain-aware (the security-log precedent)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_purge_audit_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'audit_log_days')::int, 365), 365); upto bigint; n bigint := 0; h bigint;
BEGIN
  -- grant-gate: only the log_purge job (signed job context with job_name = log_purge) purges the audit log.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'log_purge' THEN
    RAISE EXCEPTION 'log_purge_audit_log: the log_purge job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.audit'));
  SELECT seq, purged_through INTO h, upto FROM public.log_chain_heads WHERE log = 'audit' FOR UPDATE;
  SELECT coalesce(min(c.seq) - 1, h) INTO upto FROM public.audit_log_chain c JOIN public.audit_log a ON a.id = c.audit_id
  WHERE c.seq > (SELECT purged_through FROM public.log_chain_heads WHERE log = 'audit') AND a."at" >= now() - make_interval(days => days);
  IF upto <= (SELECT purged_through FROM public.log_chain_heads WHERE log = 'audit') THEN RETURN 0; END IF;
  -- export before purge: the prefix lands in the archive in the same transaction
  INSERT INTO public.audit_log_archive (id, "at", actor_id, on_behalf_of, action, entity_type, entity_id, site_id, region_id, "before", "after", reason,
    is_admin_override, ip, user_agent, request_id, module_key, session_id, auth_method, mfa, stepup_verified, via, batch_id, batch_row, device, job_name)
  SELECT a.id, a."at", a.actor_id, a.on_behalf_of, a.action, a.entity_type, a.entity_id, a.site_id, a.region_id, a."before", a."after", a.reason,
    a.is_admin_override, a.ip, a.user_agent, a.request_id, a.module_key, a.session_id, a.auth_method, a.mfa, a.stepup_verified, a.via, a.batch_id, a.batch_row, a.device, a.job_name
  FROM public.audit_log a JOIN public.audit_log_chain c ON c.audit_id = a.id WHERE c.seq <= upto;
  PERFORM set_config('pmis.log_purge', 'audit_log', true);
  DELETE FROM public.audit_log a USING public.audit_log_chain c WHERE c.audit_id = a.id AND c.seq <= upto;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  UPDATE public.log_chain_heads SET purged_through = upto, updated_at = clock_timestamp() WHERE log = 'audit';
  -- the nightly job has no signed-in actor, so the purge records itself directly (actor NULL, the chain trigger still seals it)
  INSERT INTO public.audit_log (action, entity_type, entity_id, "after", reason)
  VALUES ('audit_log.purge', 'audit_log', NULL, jsonb_build_object('purged_through', upto, 'rows', n, 'retention_days', days), 'retention purge');
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The archive reader: System Admin only, the read itself audited (the security-log reader's shape)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_archive_read(p jsonb, p_limit integer) RETURNS SETOF public.audit_log_archive
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 10001);
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'audit archive: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((p ->> 'no_audit')::boolean, false) THEN
    PERFORM public.log_audit_write('audit_archive.read', 'audit_log_archive', NULL, NULL, p - 'cursor_at' - 'cursor_id' - 'no_audit', NULL);
  END IF;
  RETURN QUERY
  SELECT a.* FROM public.audit_log_archive a
  WHERE (p ->> 'from' IS NULL OR a."at" >= (p ->> 'from')::timestamptz)
    AND (p ->> 'to' IS NULL OR a."at" < (p ->> 'to')::timestamptz)
    AND (p ->> 'action' IS NULL OR a.action = p ->> 'action')
    AND (p ->> 'q' IS NULL OR a.entity_id = p ->> 'q' OR a.request_id = p ->> 'q' OR a.module_key = p ->> 'q')
    AND (p ->> 'cursor_at' IS NULL OR (a."at", a.id) < ((p ->> 'cursor_at')::timestamptz, (p ->> 'cursor_id')::bigint))
  ORDER BY a."at" DESC, a.id DESC LIMIT lim;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Owners and grants (the 0045 pattern): the definer functions belong to pmis_definer, the app may only execute them
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT ON public.audit_log_archive TO pmis_definer;
    GRANT SELECT, DELETE ON public.audit_log TO pmis_definer;
    GRANT SELECT, UPDATE ON public.log_chain_heads TO pmis_definer;
    FOREACH f IN ARRAY ARRAY[
      'log_retention_json()', 'log_set_retention(integer,integer,integer,text,integer)', 'log_purge_audit_log()', 'audit_archive_read(jsonb,integer)'
    ] LOOP
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'log_retention_json()', 'log_set_retention(integer,integer,integer,text,integer)', 'log_purge_audit_log()', 'audit_archive_read(jsonb,integer)'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
