-- 99901_test2_transport_activation_pmo14 (TEST2-20261218-28/29/31: P01/P02/P04).
-- Mirror: db/sql/99901_test2_transport_activation_pmo14.sql (kept byte-identical).
-- 99901 sorts after 12225/12077/12079 in lexicographic order, so on a fresh database
-- this runs after the transport store and the ai48 settings core it builds on.
--
-- P01: the SMTP/VAPID activation gate is lifted. effective_enabled is the stored
-- truth (switched on AND complete), and notification_transport_runtime is the one
-- definer door the senders read at send time (secret_enc unsealed in-server only,
-- never over HTTP). The server environment stays the fallback in code.
-- P04: the two pmo14 surfaces stop sharing one group/settings identity: stored
-- settings move ai48.pmo14b -> ai48.pmo14-benefits and ai48.pmo14 ->
-- ai48.pmo14-readiness (copy, never delete: the old rows stay readable).
-- P02: the one ai48 background tick is a job_registry loop (ai48_triggers).

CREATE OR REPLACE FUNCTION notification_transport_json(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('channel', t.channel, 'enabled', t.enabled, 'config', t.config,
    'has_secret', t.secret_enc IS NOT NULL, 'version', t.version, 'updated_at', t.updated_at,
    'effective_enabled', t.enabled AND CASE t.channel
      WHEN 'smtp' THEN (t.config ? 'host' AND t.config ? 'port' AND t.config ? 'tls' AND t.config ? 'from'
        AND (coalesce(t.config ->> 'username', '') = '' OR t.secret_enc IS NOT NULL))
      ELSE (t.config ? 'public_key' AND t.config ? 'subject' AND t.secret_enc IS NOT NULL)
    END,
    'activation_gate', 'settings')
  FROM public.notification_transport_settings t WHERE t.channel = p_channel
$$;

-- The sender door: the enabled stored row with its sealed secret, for the app
-- role only (the API unseals inside the server; nothing here reaches HTTP).
CREATE OR REPLACE FUNCTION notification_transport_runtime(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN t.enabled THEN jsonb_build_object(
      'channel', t.channel, 'enabled', true, 'config', t.config, 'secret_enc', t.secret_enc)
    ELSE NULL END
  FROM public.notification_transport_settings t WHERE t.channel = p_channel
$$;

-- The save audit row must not keep claiming effective_enabled=false.
DO $do$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_notification_transport(text,boolean,jsonb,text,boolean,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '9982: admin_save_notification_transport not found'; END IF;
  IF position('''effective_enabled'', false' IN def) > 0 THEN
    def := replace(def, '''effective_enabled'', false',
      '''effective_enabled'', coalesce(p_enabled, false) AND CASE WHEN p_channel = ''smtp'' THEN (cfg ? ''host'' AND cfg ? ''port'' AND cfg ? ''tls'' AND cfg ? ''from'' AND (coalesce(cfg ->> ''username'', '''') = '''' OR hassecret)) ELSE (cfg ? ''public_key'' AND cfg ? ''subject'' AND hassecret) END');
    EXECUTE def;
  END IF;
END $do$;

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

-- P04: copy stored pmo14 settings (and their history) to the two distinct keys.
INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason, updated_by, updated_at)
SELECT scope, scope_id, 'ai48.pmo14-benefits', value, version, reason, updated_by, updated_at
  FROM public.ai48_settings WHERE key = 'ai48.pmo14b'
ON CONFLICT (scope, scope_id, key) DO NOTHING;
INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason, updated_by, updated_at)
SELECT scope, scope_id, 'ai48.pmo14-readiness', value, version, reason, updated_by, updated_at
  FROM public.ai48_settings WHERE key = 'ai48.pmo14'
ON CONFLICT (scope, scope_id, key) DO NOTHING;
INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason, changed_by, changed_at)
SELECT scope, scope_id, 'ai48.pmo14-benefits', value, version, reason, changed_by, changed_at
  FROM public.ai48_settings_history h WHERE h.key = 'ai48.pmo14b'
   AND NOT EXISTS (SELECT 1 FROM public.ai48_settings_history x
     WHERE x.scope = h.scope AND x.scope_id = h.scope_id AND x.key = 'ai48.pmo14-benefits'
       AND x.version = h.version AND x.changed_at = h.changed_at);
INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason, changed_by, changed_at)
SELECT scope, scope_id, 'ai48.pmo14-readiness', value, version, reason, changed_by, changed_at
  FROM public.ai48_settings_history h WHERE h.key = 'ai48.pmo14'
   AND NOT EXISTS (SELECT 1 FROM public.ai48_settings_history x
     WHERE x.scope = h.scope AND x.scope_id = h.scope_id AND x.key = 'ai48.pmo14-readiness'
       AND x.version = h.version AND x.changed_at = h.changed_at);

-- P02: one registry row for the one ai48 tick (admin switch with reason/audit).
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('ai48_triggers', 'AI design triggers (ai48 tick)', 'محفزات تصميم الذكاء الاصطناعي', 'minutes')
ON CONFLICT (code) DO NOTHING;
