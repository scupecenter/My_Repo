-- 3824_approval_limits_switch: the Settings door of the master switch `approval_limits` (seeded OFF in 3820). GR-7c, part (a).
-- Mirror: apps/api/prisma/migrations/3824_approval_limits_switch/migration.sql (kept identical).
-- Additive: two functions. The switch is changed only through admin_save_approval_limits (reason, If-Match, one audit row). No table, no grant on a table, no permission change.
-- Rollout: Applies to: Settings > Registers > Approval limits. NOT applied: enforcement (migration 3825).
CREATE OR REPLACE FUNCTION approval_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'approval_limits_json: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'approval_limits';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_approval_limits(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'On or off.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('approval_limits', '{"enabled": false}'::jsonb, 'GR-7c: approval limits by amount. Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'approval_limits' FOR UPDATE;
  cur := public.approval_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'approval_limits';
  after := public.approval_limits_json();
  PERFORM public.log_audit_write('approval_limits_update', 'setting', 'approval_limits', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['approval_limits_json()', 'admin_save_approval_limits(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['approval_limits_json()', 'admin_save_approval_limits(boolean,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
