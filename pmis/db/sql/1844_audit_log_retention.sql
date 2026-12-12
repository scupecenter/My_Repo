-- 1844: audit_log retention. The audit log keeps 365 days by default (logs.retention.audit_log_days, floor 365, configurable in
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

-- RLS on, no policy: no direct path; the definer reader is the only door.
ALTER TABLE public.audit_log_archive ENABLE ROW LEVEL SECURITY;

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
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('system_log_days', coalesce((v ->> 'system_log_days')::int, 365), 'security_log_days', coalesce((v ->> 'security_log_days')::int, 730),
    'audit_log_days', coalesce((v ->> 'audit_log_days')::int, 365), 'version', coalesce((v ->> 'version')::int, 1), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'logs.retention'), '{}'::jsonb) AS v) x
  LEFT JOIN public.settings s ON s.key = 'logs.retention'
$$;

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
-- 3b. Legal hold (off by default): while active, the purge deletes nothing in scope, whatever the
-- retention days say. Full settings in logs.legal_hold {enabled, scope, matter, hold_until,
-- notify_on_release}: enabling needs a matter and a non-empty scope; releasing, narrowing the scope
-- or bringing hold_until earlier needs step-up; every change is audited (legal_hold_set /
-- legal_hold_released) with reason and If-Match version, and a release raises the System Admin
-- alert when notify_on_release was on. Scope enforcement covers all three purge doors in this
-- carrier: audit_log (section 4 below) and the security_log/system_log purges redefined in
-- section 4b with the same guard, so no scope waits for a later merge.
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('logs.legal_hold',
        '{"enabled":false,"scope":["audit_log"],"matter":"","hold_until":null,"notify_on_release":true,"version":1}'::jsonb,
        'Legal hold on log purge (off by default).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.log_legal_hold_active(p_scope text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (value ->> 'enabled')::boolean
                     AND (value -> 'scope') @> to_jsonb(p_scope)
                     AND ((value ->> 'hold_until') IS NULL OR (value ->> 'hold_until')::timestamptz > now())
                   FROM public.settings WHERE key = 'logs.legal_hold'), false)
$$;

CREATE OR REPLACE FUNCTION public.log_legal_hold_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'scope', coalesce(v -> 'scope', '["audit_log"]'::jsonb),
    'matter', coalesce(v ->> 'matter', ''),
    'hold_until', v -> 'hold_until',
    'notify_on_release', coalesce((v ->> 'notify_on_release')::boolean, true),
    'active', (public.log_legal_hold_active('audit_log') OR public.log_legal_hold_active('security_log') OR public.log_legal_hold_active('system_log')),
    'version', coalesce((v ->> 'version')::int, 1),
    'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'logs.legal_hold'), '{}'::jsonb) AS v) x
  LEFT JOIN public.settings s ON s.key = 'logs.legal_hold'
$$;

CREATE OR REPLACE FUNCTION public.log_set_legal_hold(p_cfg jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; nv int; aid bigint; releasing boolean; weakening boolean;
  new_scope jsonb := coalesce(p_cfg -> 'scope', '["audit_log"]'::jsonb);
BEGIN
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN RAISE EXCEPTION 'legal hold: admin.settings edit required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason is required.'); END IF;
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' OR jsonb_typeof(p_cfg -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || jsonb_build_object('path', '/enabled', 'code', 'invalid', 'message', 'enabled is a boolean.');
  END IF;
  IF coalesce((p_cfg ->> 'enabled')::boolean, false) AND length(trim(coalesce(p_cfg ->> 'matter', ''))) < 3 THEN
    errs := errs || jsonb_build_object('path', '/matter', 'code', 'required', 'message', 'A matter is required while the hold is on.');
  END IF;
  IF jsonb_typeof(new_scope) <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(new_scope) e WHERE e NOT IN ('audit_log', 'security_log', 'system_log'))
       OR (coalesce((p_cfg ->> 'enabled')::boolean, false) AND jsonb_array_length(new_scope) = 0) THEN
    errs := errs || jsonb_build_object('path', '/scope', 'code', 'invalid', 'message', 'scope is a non-empty list of audit_log, security_log, system_log while the hold is on.');
  END IF;
  IF (p_cfg ->> 'hold_until') IS NOT NULL AND (p_cfg ->> 'hold_until')::timestamptz <= now() THEN
    errs := errs || jsonb_build_object('path', '/hold_until', 'code', 'out_of_range', 'message', 'hold_until is in the future, or null for no expiry.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'logs.legal_hold' FOR UPDATE;
  cur := public.log_legal_hold_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The legal hold changed since you read it.')); END IF;
  releasing := coalesce((cur ->> 'enabled')::boolean, false) AND NOT coalesce((p_cfg ->> 'enabled')::boolean, false);
  weakening := coalesce((cur ->> 'enabled')::boolean, false) AND (releasing
    OR NOT (new_scope @> coalesce(cur -> 'scope', '[]'::jsonb))
    OR ((p_cfg ->> 'hold_until') IS NOT NULL AND ((cur ->> 'hold_until') IS NULL OR (p_cfg ->> 'hold_until')::timestamptz < (cur ->> 'hold_until')::timestamptz)));
  IF weakening AND NOT public.log_actor_stepped_up() THEN PERFORM public.wf_err('step_up_required', '{}'::jsonb); END IF;
  nv := (cur ->> 'version')::int + 1;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('logs.legal_hold', jsonb_build_object(
      'enabled', (p_cfg ->> 'enabled')::boolean,
      'scope', new_scope,
      'matter', left(trim(coalesce(p_cfg ->> 'matter', '')), 500),
      'hold_until', p_cfg -> 'hold_until',
      'notify_on_release', coalesce((p_cfg ->> 'notify_on_release')::boolean, true),
      'version', nv), 'Legal hold on log purge', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  aid := public.log_audit_write(CASE WHEN releasing THEN 'legal_hold_released' ELSE 'legal_hold_set' END,
    'setting', 'logs.legal_hold', cur - 'updated_at' - 'updated_by',
    public.log_legal_hold_json() - 'updated_at' - 'updated_by', p_reason);
  IF releasing AND coalesce((cur ->> 'notify_on_release')::boolean, true) THEN
    PERFORM public.sec_alert_raise('legal_hold_released', 'high', 'Legal hold on log purge was released',
      jsonb_build_object('audit_id', aid, 'matter', cur ->> 'matter', 'scope', cur -> 'scope', 'reason', p_reason),
      'legal_hold_released:' || aid::text, public.app_actor(), public.log_ctx_inet('ip'));
  END IF;
  RETURN public.log_legal_hold_json();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3b. The purge deletes audit_log rows, so the two foreign keys into audit_log go: the chain entries stay as the
--     verification anchor past purged_through (the security_log_chain shape, whose security_id has no foreign key),
--     and the field changes stay as their own evidence (they carry at/actor/field and are read by entity, not by audit row).
--     The legal-hold release alert rule joins security_alerts_rule_check and the configurable severities, patched in
--     place from the stored text (the 0420 pattern), so rules added by other migrations stay.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.audit_log_chain DROP CONSTRAINT IF EXISTS audit_log_chain_audit_id_fkey;
ALTER TABLE public.audit_field_changes DROP CONSTRAINT IF EXISTS audit_field_changes_audit_id_fkey;

DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c WHERE c.conrelid = 'public.security_alerts'::regclass AND c.conname = 'security_alerts_rule_check';
  IF def IS NOT NULL AND def NOT LIKE '%legal_hold_released%' THEN
    def := replace(def, '''retention_reduced''::text', '''retention_reduced''::text, ''legal_hold_released''::text');
    IF def NOT LIKE '%legal_hold_released%' THEN RAISE EXCEPTION 'security_alerts_rule_check: unexpected definition'; END IF;
    ALTER TABLE public.security_alerts DROP CONSTRAINT security_alerts_rule_check;
    EXECUTE 'ALTER TABLE public.security_alerts ADD CONSTRAINT security_alerts_rule_check ' || def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.sec_rule_default_severities()'::regprocedure) INTO def;
  IF def NOT LIKE '%legal_hold_released%' THEN
    def := replace(def, '"backup_missing": "high"', '"backup_missing": "high", "legal_hold_released": "high"');
    IF def NOT LIKE '%legal_hold_released%' THEN RAISE EXCEPTION 'sec_rule_default_severities: unexpected definition'; END IF;
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The purge: archive the expired prefix, then delete it, chain-aware (the security-log precedent)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_purge_audit_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'audit_log_days')::int, 365), 365); upto bigint; n bigint := 0; h bigint; purged0 bigint;
BEGIN
  -- Door rule: the purge runs only as the signed log_purge job (job-runs.service.ts purge()); there is no person on this path.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'log_purge' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed log_purge job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF public.log_legal_hold_active('audit_log') THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.audit'));
  SELECT seq, purged_through INTO h, purged0 FROM public.log_chain_heads WHERE log = 'audit' FOR UPDATE;
  upto := purged0;
  SELECT coalesce(min(c.seq) - 1, h) INTO upto FROM public.audit_log_chain c JOIN public.audit_log a ON a.id = c.audit_id
  WHERE c.seq > purged0 AND a."at" >= now() - make_interval(days => days);
  IF upto <= purged0 THEN RETURN 0; END IF;
  -- export before purge: the prefix lands in the archive in the same transaction
  INSERT INTO public.audit_log_archive (id, "at", actor_id, on_behalf_of, action, entity_type, entity_id, site_id, region_id, "before", "after", reason,
    is_admin_override, ip, user_agent, request_id, module_key, session_id, auth_method, mfa, stepup_verified, via, batch_id, batch_row, device, job_name)
  SELECT a.id, a."at", a.actor_id, a.on_behalf_of, a.action, a.entity_type, a.entity_id, a.site_id, a.region_id, a."before", a."after", a.reason,
    a.is_admin_override, a.ip, a.user_agent, a.request_id, a.module_key, a.session_id, a.auth_method, a.mfa, a.stepup_verified, a.via, a.batch_id, a.batch_row, a.device, a.job_name
  FROM public.audit_log a JOIN public.audit_log_chain c ON c.audit_id = a.id WHERE c.seq > purged0 AND c.seq <= upto;
  PERFORM set_config('pmis.log_purge', 'audit_log', true);
  DELETE FROM public.audit_log a USING public.audit_log_chain c WHERE c.audit_id = a.id AND c.seq > purged0 AND c.seq <= upto;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  UPDATE public.log_chain_heads SET purged_through = upto, updated_at = clock_timestamp() WHERE log = 'audit';
  -- The purge runs as the signed job with no signed-in actor, so the audit row is written directly
  -- (the deployment_recorded pattern), carrying via/job_name instead of an actor.
  INSERT INTO public.audit_log (action, entity_type, after, via, job_name)
  VALUES ('audit_log.purge', 'audit_log',
    jsonb_build_object('purged_through', upto, 'rows', n, 'retention_days', days), 'job', 'log_purge');
  RETURN n;
END $$;


-- ---------------------------------------------------------------------------------------------------------------------
-- 4b. The security_log and system_log purge doors (044) gain the same legal-hold guard and the
--     same signed-job door rule as the audit purge above, redefined here so every scope in
--     logs.legal_hold is enforced by this carrier. Bodies are the 044 bodies unchanged apart
--     from the two guards and the security delete's lower bound (purged_through, as in
--     section 4); ownership and grants are re-asserted exactly as 044 set them
--     (system: pmis_definer; security: pmis_identity_owner), and the identity owner gains
--     EXECUTE on log_legal_hold_active, which its definer purge now calls.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_purge_system_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'system_log_days')::int, 365), 90); n bigint;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'log_purge' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed log_purge job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.log_legal_hold_active('system_log') THEN RETURN 0; END IF;
  PERFORM set_config('pmis.log_purge', 'system_log', true);
  DELETE FROM public.system_log WHERE at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.log_purge_security_log() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE days int := greatest(coalesce((public.log_setting('logs.retention', '{}'::jsonb) ->> 'security_log_days')::int, 730), 365); upto bigint; n bigint := 0; h bigint; purged0 bigint;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'log_purge' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed log_purge job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.log_legal_hold_active('security_log') THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pmis.log_chain.security'));
  SELECT seq, purged_through INTO h, purged0 FROM public.log_chain_heads WHERE log = 'security' FOR UPDATE;
  SELECT coalesce(min(c.seq) - 1, h) INTO upto FROM public.security_log_chain c JOIN public.security_log s ON s.id = c.security_id
  WHERE c.seq > purged0 AND s.at >= now() - make_interval(days => days);
  IF upto <= purged0 THEN RETURN 0; END IF;
  PERFORM set_config('pmis.log_purge', 'security_log', true);
  -- Only the newly expired prefix (purged0, upto]: rows at or below purged0 are already accounted
  -- as purged and must not be re-deleted (the append-only guard rightly refuses the young ones).
  DELETE FROM public.security_log s USING public.security_log_chain c WHERE c.security_id = s.id AND c.seq > purged0 AND c.seq <= upto;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('pmis.log_purge', '', true);
  UPDATE public.log_chain_heads SET purged_through = upto, updated_at = clock_timestamp() WHERE log = 'security';
  RETURN n;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.log_purge_system_log() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.log_purge_system_log() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_purge_system_log() TO pmis_definer';
  EXECUTE 'ALTER FUNCTION public.log_purge_security_log() OWNER TO pmis_identity_owner';
  EXECUTE 'REVOKE ALL ON FUNCTION public.log_purge_security_log() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_purge_security_log() TO pmis_identity_owner, pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_legal_hold_active(text) TO pmis_identity_owner';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_purge_system_log() TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.log_purge_security_log() TO pmis_app';
  END IF;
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

-- --------------------------------------------------------------------------------------------------------------------
-- 6. Ownership and rights (the 0045 pattern): the new doors are owned by pmis_definer, never PUBLIC; the purge deletes
--    audit_log rows only through the guard exception above, and writes/reads the archive only through these doors.
-- --------------------------------------------------------------------------------------------------------------------
GRANT DELETE ON public.audit_log TO pmis_definer;
GRANT SELECT, INSERT ON public.audit_log_archive TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'log_set_retention(integer,integer,integer,text,integer)', 'log_purge_audit_log()', 'audit_archive_read(jsonb,integer)',
    'log_legal_hold_json()', 'log_legal_hold_active(text)', 'log_set_legal_hold(jsonb,text,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
