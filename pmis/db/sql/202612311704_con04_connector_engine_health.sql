-- CON-04: real engine health for embedded/settings-page connector tiles.
-- A tile is healthy only when its own engine store proves configuration;
-- an empty form, a missing policy row or a switched-off transport is
-- reported not_configured, never "enabled and healthy".
-- Mirror: db/sql/202612311704_con04_connector_engine_health.sql (byte-identical).
CREATE OR REPLACE FUNCTION public.connector_engine_health_json(p_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_configured boolean := false;
  v_enabled boolean := false;
  v_detail text := 'Engine is not configured.';
  v_n integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_key = 'connect' THEN
    SELECT value IS NOT NULL AND value <> '{}'::jsonb INTO v_configured
      FROM public.settings WHERE key = 'connect.policies';
    v_configured := coalesce(v_configured, false);
    v_enabled := v_configured;
    v_detail := CASE WHEN v_configured THEN 'Connect policies are saved and in force.'
                     ELSE 'Save the Connect policies on the Connect settings page first.' END;
  ELSIF p_key IN ('e2e', 'e2e-encryption') THEN
    SELECT count(*) INTO v_n FROM public.connect_e2e_keys WHERE revoked_at IS NULL;
    v_configured := v_n > 0;
    v_enabled := v_configured;
    v_detail := CASE WHEN v_configured THEN v_n || ' active end-to-end key(s) registered.'
                     ELSE 'No active end-to-end key is registered yet.' END;
  ELSIF p_key IN ('background_jobs', 'background-jobs') THEN
    SELECT coalesce(bool_or(is_active), false) INTO v_enabled
      FROM public.job_registry WHERE code = 'durable_jobs';
    v_configured := EXISTS (SELECT 1 FROM public.job_registry WHERE code = 'durable_jobs');
    v_detail := CASE WHEN v_enabled THEN 'The durable jobs loop is registered and active.'
                     WHEN v_configured THEN 'The durable jobs loop is registered but switched off.'
                     ELSE 'The durable jobs loop is not registered.' END;
  ELSIF p_key IN ('push', 'push-notifications') THEN
    SELECT enabled AND secret_enc IS NOT NULL
             AND coalesce(config ->> 'public_key', '') <> ''
             AND coalesce(config ->> 'subject', '') <> '',
           enabled
      INTO v_configured, v_enabled
      FROM public.notification_transport_settings WHERE channel = 'vapid';
    v_configured := coalesce(v_configured, false);
    v_enabled := coalesce(v_enabled, false);
    v_detail := CASE WHEN v_configured THEN 'Web Push VAPID settings are complete and switched on.'
                     ELSE 'Complete the VAPID settings on the Push settings page and switch the channel on.' END;
  ELSIF p_key IN ('smtp', 'smtp-email') THEN
    SELECT enabled AND coalesce(config ->> 'host', '') <> ''
             AND coalesce(config ->> 'from', '') <> '',
           enabled
      INTO v_configured, v_enabled
      FROM public.notification_transport_settings WHERE channel = 'smtp';
    v_configured := coalesce(v_configured, false);
    v_enabled := coalesce(v_enabled, false);
    v_detail := CASE WHEN v_configured THEN 'SMTP transport is complete and switched on.'
                     ELSE 'Complete the SMTP settings on the mail settings page and switch the channel on.' END;
  ELSIF p_key = 'scim' THEN
    SELECT coalesce((public.ext_setting_for('scim') ->> 'enabled')::boolean, false),
           coalesce(public.ext_setting_for('scim') -> 'config' ->> 'issuer', '') <> ''
      INTO v_enabled, v_configured;
    v_configured := coalesce(v_configured, false) AND coalesce(v_enabled, false);
    v_detail := CASE WHEN v_configured THEN 'SCIM provisioning is configured and enabled.'
                     ELSE 'Configure the SCIM issuer and secret on the SSO settings page.' END;
  ELSE
    RETURN jsonb_build_object('key', p_key, 'configured', false, 'enabled', false,
      'healthy', false, 'detail', 'No embedded engine health door for this connector.');
  END IF;
  RETURN jsonb_build_object('key', p_key, 'configured', v_configured,
    'enabled', v_enabled, 'healthy', v_configured AND v_enabled, 'detail', v_detail);
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connector_engine_health_json(text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
