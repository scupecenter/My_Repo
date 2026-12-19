-- 12431_delegation_policy: delegation/deputisation activation policy from Settings.
-- Mirror: db/sql/12431_delegation_policy.sql (kept byte-identical).
--
-- One policy row: enabled, maximum duration in days (null = no limit), whether a full delegation
-- is allowed, whether re-delegation is allowed, and whether the parties are notified. The default
-- row keeps today's behaviour (enabled, no duration limit, full and re-delegation allowed, notify),
-- so nothing changes until an admin edits the policy on the Delegation screen. Doors are
-- admin.settings with a reason, version-checked and audited. delegation_policy_check is the one
-- enforcement read the create path calls before idm_delegate: a disabled policy, a full delegation
-- the policy forbids, re-delegation the policy forbids, an open-ended delegation under a duration
-- limit, or a duration over the limit are all refused with a readable reason. The dry-run test
-- answers the same check for a candidate without creating anything. No secret, no environment
-- variable, no new permission key.

CREATE TABLE IF NOT EXISTS delegation_policy (
  id integer PRIMARY KEY CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  max_days integer CHECK (max_days IS NULL OR max_days BETWEEN 1 AND 3650),
  allow_full boolean NOT NULL DEFAULT true,
  allow_redelegate boolean NOT NULL DEFAULT true,
  notify_parties boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO delegation_policy (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON delegation_policy FROM PUBLIC;
ALTER TABLE delegation_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE delegation_policy FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON delegation_policy;
CREATE POLICY rls_definer ON delegation_policy TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION delegation_policy_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', t.enabled, 'max_days', t.max_days,
    'allow_full', t.allow_full, 'allow_redelegate', t.allow_redelegate,
    'notify_parties', t.notify_parties, 'version', t.version,
    'updated_at', t.updated_at, 'updated_by', t.updated_by)
  FROM public.delegation_policy t WHERE t.id = 1
$$;

CREATE OR REPLACE FUNCTION admin_delegation_policy() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.delegation_policy_json();
END $$;

CREATE OR REPLACE FUNCTION admin_save_delegation_policy(p_enabled boolean, p_max_days integer,
  p_allow_full boolean, p_allow_redelegate boolean, p_notify_parties boolean,
  p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.delegation_policy; errs jsonb := '[]'::jsonb; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.delegation_policy WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_enabled IS NULL OR p_allow_full IS NULL OR p_allow_redelegate IS NULL OR p_notify_parties IS NULL THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'enabled, allow_full, allow_redelegate and notify_parties are true or false.');
  END IF;
  IF p_max_days IS NOT NULL AND (p_max_days < 1 OR p_max_days > 3650) THEN
    errs := errs || public.reg_err_item('/max_days', 'out_of_range', 'Maximum duration from 1 to 3650 days, or empty for no limit.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.delegation_policy_json();
  UPDATE public.delegation_policy SET enabled = p_enabled, max_days = p_max_days,
    allow_full = p_allow_full, allow_redelegate = p_allow_redelegate, notify_parties = p_notify_parties,
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE id = 1;
  PERFORM public.log_audit_write('delegation_policy_save', 'delegation_policy', '1', before,
    public.delegation_policy_json(), btrim(p_reason));
  RETURN public.delegation_policy_json();
END $$;

CREATE OR REPLACE FUNCTION admin_reset_delegation_policy(p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.delegation_policy; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.delegation_policy WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.delegation_policy_json();
  UPDATE public.delegation_policy SET enabled = true, max_days = NULL, allow_full = true,
    allow_redelegate = true, notify_parties = true,
    version = version + 1, updated_at = clock_timestamp(), updated_by = public.app_actor()
   WHERE id = 1;
  PERFORM public.log_audit_write('delegation_policy_reset', 'delegation_policy', '1', before,
    public.delegation_policy_json(), btrim(p_reason));
  RETURN public.delegation_policy_json();
END $$;

-- The one enforcement check. Returns {ok, reasons[], notify_parties}; the create path refuses
-- when ok is false, and the screen test shows the same answer without creating anything.
CREATE OR REPLACE FUNCTION delegation_policy_check(p_scope text, p_allow_redelegate boolean,
  p_valid_from timestamptz, p_valid_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.delegation_policy; reasons jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- FOR SHARE: a policy save (UPDATE) and a create judged under the old policy cannot both
  -- commit; the save waits for the create, or the check waits and reads the new policy.
  SELECT * INTO cur FROM public.delegation_policy WHERE id = 1 FOR SHARE;
  IF NOT cur.enabled THEN reasons := reasons || '"Delegation is disabled in Settings."'::jsonb; END IF;
  IF p_scope = 'full' AND NOT cur.allow_full THEN
    reasons := reasons || '"A full delegation is not allowed by the delegation policy."'::jsonb;
  END IF;
  IF coalesce(p_allow_redelegate, false) AND NOT cur.allow_redelegate THEN
    reasons := reasons || '"Re-delegation is not allowed by the delegation policy."'::jsonb;
  END IF;
  IF cur.max_days IS NOT NULL THEN
    IF p_valid_to IS NULL THEN
      reasons := reasons || ('"An end date is required: the delegation policy limits a delegation to ' || cur.max_days || ' days."')::jsonb;
    ELSIF p_valid_to - p_valid_from > make_interval(days => cur.max_days) THEN
      reasons := reasons || ('"The delegation is longer than the policy maximum of ' || cur.max_days || ' days."')::jsonb;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', jsonb_array_length(reasons) = 0, 'reasons', reasons,
    'notify_parties', cur.notify_parties, 'policy', public.delegation_policy_json());
END $$;

CREATE OR REPLACE FUNCTION admin_delegation_policy_test(p_scope text, p_allow_redelegate boolean,
  p_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_scope NOT IN ('full', 'partial') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/scope', 'invalid', 'Scope is full or partial.'))));
  END IF;
  RETURN public.delegation_policy_check(p_scope, coalesce(p_allow_redelegate, false), now(),
    CASE WHEN p_days IS NULL THEN NULL ELSE now() + make_interval(days => greatest(p_days, 0)) END)
    || jsonb_build_object('dry_run', true);
END $$;

-- Notify the delegate through the central notification unit (notify_emit, 4919: the one write
-- path, so the catalogue check and the policy gate apply). The door takes the delegation id
-- only: the caller must be the delegator of a live delegation, and the recipients, title and
-- body are read from that row, so no signed-in actor can mint a notice with a chosen text to a
-- chosen person. A user target is told directly; a role target tells its current holders and a
-- group target its members (active users, never the delegator). Owner pmis_identity_owner, the
-- identity writer that owns delegations and already holds EXECUTE on notify_emit (4919).
CREATE OR REPLACE FUNCTION delegation_notify(p_delegation uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); d public.delegations; rcpts uuid[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.delegations WHERE id = p_delegation AND from_user_id = a AND NOT revoked;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'only the delegator can notify about their delegation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT array_agg(u.id) INTO rcpts FROM public.users u
   WHERE u.status = 'active' AND NOT u.is_break_glass AND u.id <> a AND (
        (d.target_kind = 'user' AND u.id = d.target_user_id)
     OR (d.target_kind = 'role' AND EXISTS (SELECT 1 FROM public.user_role_assignments r
          WHERE r.user_id = u.id AND r.role_id = d.target_role_id
            AND r.valid_from <= now() AND (r.valid_to IS NULL OR r.valid_to > now())))
     OR (d.target_kind = 'group' AND EXISTS (SELECT 1 FROM public.group_members gm
          JOIN public.groups g ON g.id = gm.group_id AND g.is_active
          WHERE gm.user_id = u.id AND gm.group_id = d.target_group_id)));
  IF rcpts IS NOT NULL THEN
    PERFORM public.notify_emit(rcpts, 'delegation', 'Delegation granted', left(d.reason, 2000), '/admin/delegation');
  END IF;
END $$;

-- The mail kind catalogue gains delegation (patched in place, the migration 0363 pattern); not mailed until an admin lists it.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('mail_kind_catalogue()'::regprocedure);
  IF position('''delegation''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''delegation''\\1]) WITH ORDINALITY');
    IF position('''delegation''' IN def) = 0 THEN RAISE EXCEPTION 'mail_kind_catalogue: delegation kind was not added'; END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text; app_role text;
BEGIN
  FOREACH f IN ARRAY ARRAY['delegation_policy_json()', 'admin_delegation_policy()',
    'admin_save_delegation_policy(boolean,integer,boolean,boolean,boolean,text,integer)',
    'admin_reset_delegation_policy(text,integer)',
    'delegation_policy_check(text,boolean,timestamptz,timestamptz)',
    'admin_delegation_policy_test(text,boolean,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE ON delegation_policy TO pmis_definer;
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', 'delegation_notify(uuid)');
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', 'delegation_notify(uuid)');
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_identity_owner', 'delegation_notify(uuid)');
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_delegation_policy(),
      admin_save_delegation_policy(boolean, integer, boolean, boolean, boolean, text, integer),
      admin_reset_delegation_policy(text, integer),
      delegation_policy_check(text, boolean, timestamptz, timestamptz),
      admin_delegation_policy_test(text, boolean, integer), delegation_notify(uuid) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_delegation_policy(),
      admin_save_delegation_policy(boolean, integer, boolean, boolean, boolean, text, integer),
      admin_reset_delegation_policy(text, integer),
      delegation_policy_check(text, boolean, timestamptz, timestamptz),
      admin_delegation_policy_test(text, boolean, integer), delegation_notify(uuid) TO sham_app;
  END IF;
  -- Dual revoke: app_grants.sql grants sham_app directly and pmis_app rights
  -- flow to it through membership, so one statement must name both roles or a
  -- grant survives. Each branch revokes only roles that exist; when sham_app
  -- is absent there is no direct grant, so revoking pmis_app alone is complete.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, SELECT ON delegation_policy FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, SELECT ON delegation_policy FROM sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    app_role := 'pmis_app';
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, SELECT ON delegation_policy FROM %I', app_role);
  END IF;
END $$;

-- Data reset: the policy is configuration (KEEP).
GRANT SELECT, UPDATE ON delegation_policy TO pmis_reset_owner;
DO $$
DECLARE def text; n text := '''notification_transport_settings'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('delegation_policy' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep-list anchor was not found'; END IF;
    EXECUTE replace(def, n, n || '''delegation_policy'', ');
  END IF;
END $$;
