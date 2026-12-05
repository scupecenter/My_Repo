-- 1377_guest_alerts_strip (contract 0.15.1377, FINAL-D3 client view): a Settings option to show the expiry chips of the alerts strip on the read-only client portal.
-- Mirror: db/sql/1377_guest_alerts_strip.sql (kept identical).
--
-- Decided by the owner: the client view may show the alerts strip as a Settings option, OFF by default; when on it shows the expiry chips only (never failed jobs or link health),
-- through a client-scoped endpoint limited to the registers and regions the client can already see. The endpoint reuses the expiry rules of the existing strip.
-- This migration adds only the setting security.guest_alerts_strip ({"enabled": false}), a reader and a guarded writer:
--   1. guest_alerts_strip_json(): enabled, version (the seconds of the last change, 0 when never changed), updated_at, updated_by. Callable by any signed-in user (it holds one flag).
--   2. admin_save_guest_alerts_strip(enabled, reason, version): admin.settings edit for all regions, a reason, If-Match, a boolean; one audit row `guest_alerts_strip_update`.
-- No table, no grant on data, no change to roles, profiles or the guest route list.

CREATE OR REPLACE FUNCTION guest_alerts_strip_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'security.guest_alerts_strip';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_guest_alerts_strip(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'On or off.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.guest_alerts_strip', '{"enabled": false}'::jsonb, 'FINAL-D3: show the expiry chips of the alerts strip on the client read-only portal (off by default; never failed jobs or link health).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.guest_alerts_strip' FOR UPDATE;
  cur := public.guest_alerts_strip_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.guest_alerts_strip';
  after := public.guest_alerts_strip_json();
  PERFORM public.log_audit_write('guest_alerts_strip_update', 'setting', 'security.guest_alerts_strip', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['guest_alerts_strip_json()', 'admin_save_guest_alerts_strip(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
