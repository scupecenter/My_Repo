-- 12412_notification_transport_activation (contract 0.15.12412): SMTP and Web Push activate directly from
-- Settings. The sealed transport settings of migration 12225 stop being dormant: when the admin enters the
-- complete values in Settings, switches the channel on and saves, the runtime sends with those values at
-- once, with no server environment file and no restart. For SMTP, an off, cleared, incomplete or
-- unreadable row fails closed with no server-environment fallback. Mirror: db/sql/12412_notification_transport_activation.sql
-- (kept byte-identical).
--
-- What changes: notification_transport_json reports effective_enabled = the stored switch and
-- activation_gate = 'settings'; the save audit records the same effective value; and a new runtime door,
-- notification_transport_runtime(channel), hands the switched-on config and the sealed secret to the API
-- process only. The door needs the signed notification_transport job context (the pattern of push_mark,
-- migration 9470), so no signed-in session can read the secret; the API decrypts it in-process and it never
-- reaches a response or a log. Completeness on switching on is already enforced by
-- admin_save_notification_transport (12225): host/port/TLS/from (and the password with a username) for SMTP,
-- public key/subject/private key for VAPID. No table, column, permission key or role change; both rows stay
-- OFF until an admin switches one on, so existing behaviour is unchanged by this migration alone.

CREATE OR REPLACE FUNCTION notification_transport_json(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('channel', t.channel, 'enabled', t.enabled, 'config', t.config,
    'has_secret', t.secret_enc IS NOT NULL, 'version', t.version, 'updated_at', t.updated_at,
    'effective_enabled', t.enabled, 'activation_gate', 'settings')
  FROM public.notification_transport_settings t WHERE t.channel = p_channel
$$;

-- The runtime door: only the API process, under the signed notification_transport job context, may read the
-- switched-on row with its sealed secret. A row that is off answers enabled=false and no secret.
-- grant-gate: reviewed internal door; caller check is the signed notification_transport job context inside the body, secrets never leave the server.
CREATE OR REPLACE FUNCTION notification_transport_runtime(p_channel text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.notification_transport_settings;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'notification_transport' THEN
    RAISE EXCEPTION 'notification_transport_runtime: the signed notification_transport job context is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_channel NOT IN ('smtp', 'vapid') THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO t FROM public.notification_transport_settings WHERE channel = p_channel;
  IF NOT FOUND OR NOT t.enabled THEN
    RETURN jsonb_build_object('channel', p_channel, 'enabled', false, 'config', '{}'::jsonb, 'secret_enc', NULL);
  END IF;
  RETURN jsonb_build_object('channel', t.channel, 'enabled', true, 'config', t.config, 'secret_enc', t.secret_enc);
END $$;

-- The save audit records the real effective value now (was hard-coded false while the gate stood).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_notification_transport(text,boolean,jsonb,text,boolean,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '12412: admin_save_notification_transport not found'; END IF;
  IF position('''effective_enabled'', p_enabled' IN def) > 0 THEN RETURN; END IF;
  IF position('''effective_enabled'', false' IN def) = 0 THEN RAISE EXCEPTION '12412: audit anchor not found'; END IF;
  EXECUTE replace(def, '''effective_enabled'', false', '''effective_enabled'', p_enabled');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notification_transport_json(text)', 'notification_transport_runtime(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notification_transport_runtime(text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION notification_transport_runtime(text) TO sham_app;
  END IF;
END $$;
