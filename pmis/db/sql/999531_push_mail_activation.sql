-- 999531_push_mail_activation (items 23-24): Push VAPID generation/test and
-- subscription administration, and mail API providers (Resend/SendGrid/
-- Mailgun) beside SMTP in the one sealed transport store.
-- Mirror: db/sql/999531_push_mail_activation.sql (kept byte-identical).
-- 999531 sorts after 99901/99951, so the transport effective_enabled truth it extends
-- is the final one on a fresh database.
-- Renumbered 99952->99953->999531 on 2026-12-24: 99952 is sso_registry_reset_guard in #4058 (reserved for #4058 first); 999531 verified free on main, in the registry, in open-PR search and among active carriers (99953 is calls_embedded_livekit in #4267, claimed first).

-- Mail API providers: the smtp channel config gains provider/from_name/
-- api_base; effective when provider is an API provider with a from address
-- and a sealed key, or the complete SMTP shape as before.
CREATE OR REPLACE FUNCTION notification_transport_json(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('channel', t.channel, 'enabled', t.enabled, 'config', t.config,
    'has_secret', t.secret_enc IS NOT NULL, 'version', t.version, 'updated_at', t.updated_at,
    'effective_enabled', t.enabled AND CASE t.channel
      WHEN 'smtp' THEN (
        (coalesce(t.config ->> 'provider', 'smtp') IN ('resend', 'sendgrid', 'mailgun')
          AND t.config ? 'from' AND t.secret_enc IS NOT NULL)
        OR (t.config ? 'host' AND t.config ? 'port' AND t.config ? 'tls' AND t.config ? 'from'
          AND (coalesce(t.config ->> 'username', '') = '' OR t.secret_enc IS NOT NULL)))
      ELSE (t.config ? 'public_key' AND t.config ? 'subject' AND t.secret_enc IS NOT NULL)
    END,
    'activation_gate', 'settings')
  FROM public.notification_transport_settings t WHERE t.channel = p_channel
$$;

DO $do$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_notification_transport(text,boolean,jsonb,text,boolean,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '99978: admin_save_notification_transport not found'; END IF;
  IF position('resend' IN def) = 0 THEN
    def := replace(def,
      '(cfg ? ''host'' AND cfg ? ''port'' AND cfg ? ''tls'' AND cfg ? ''from'' AND (coalesce(cfg ->> ''username'', '''') = '''' OR hassecret))',
      '((coalesce(cfg ->> ''provider'', ''smtp'') IN (''resend'', ''sendgrid'', ''mailgun'') AND cfg ? ''from'' AND hassecret) OR (cfg ? ''host'' AND cfg ? ''port'' AND cfg ? ''tls'' AND cfg ? ''from'' AND (coalesce(cfg ->> ''username'', '''') = '''' OR hassecret)))');
    EXECUTE def;
  END IF;
END $do$;

-- Subscription administration (System Admin): every browser, masked endpoint
-- host only in the answer the API shapes; keys never leave this door.
CREATE OR REPLACE FUNCTION push_admin_subscriptions_json(p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'web push: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(row ORDER BY created_at DESC) FROM (
    SELECT jsonb_build_object('id', s.id, 'user_id', s.user_id,
      'user_name', u.display_name, 'endpoint_host',
        split_part(split_part(s.endpoint, '://', 2), '/', 1),
      'user_agent', s.user_agent, 'created_at', s.created_at,
      'last_pushed_at', s.last_pushed_at, 'failed_count', s.failed_count) AS row,
      s.created_at
    FROM public.push_subscriptions s JOIN public.users u ON u.id = s.user_id
    ORDER BY s.created_at DESC LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)) q), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION push_admin_delete_subscription(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'web push: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(length(trim(p_reason)), 0) < 3 THEN RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  DELETE FROM public.push_subscriptions WHERE id = p_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM public.log_audit_write('push_subscription_delete', 'push_subscription', p_id::text,
    NULL, jsonb_build_object('removed', v_n), p_reason);
  RETURN jsonb_build_object('removed', v_n);
END $$;

-- The caller's own browsers, for the admin test send (server only).
CREATE OR REPLACE FUNCTION push_my_subscriptions() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'endpoint', endpoint, 'p256dh', p256dh, 'auth', auth))
    FROM public.push_subscriptions WHERE user_id = v_actor), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notification_transport_json(text)',
      'push_admin_subscriptions_json(integer)',
      'push_admin_delete_subscription(uuid,text)', 'push_my_subscriptions()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- The API calls the three push doors as the application role (the 0256
  -- push doors' shape); each door still checks the signed-in actor itself
  -- (System Admin for the admin pair, own rows for push_my_subscriptions).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION push_admin_subscriptions_json(integer),
      push_admin_delete_subscription(uuid, text), push_my_subscriptions() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION push_admin_subscriptions_json(integer),
      push_admin_delete_subscription(uuid, text), push_my_subscriptions() TO sham_app;
  END IF;
END $$;
