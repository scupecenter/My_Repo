-- 9732: Connect Mobile settings doors (contract 0.15.9732).
-- The Connect Mobile module (full manifest, icons and the one Capacitor native wrapper: Android APK/AAB, iOS IPA,
-- bundle id app.sham.connect, marketplace cards mobile:connect-mobile-android / mobile:connect-mobile-ios) sits
-- behind mobile.features (off by default). The full settings contract (communication, employee services,
-- auth/device, offline, capture, location, Arabic/English/RTL, kill switch, push, bearer-token scope,
-- distribution) is stored whole under mobile.features.settings and edited from the one Settings > Connect >
-- Mobile screen; enabled / install_prompt / android_capacitor / ios_capacitor mirror the contract fields the
-- manifest and install doors read. The server doors below add the device token registry, the APNs/FCM push sender
-- and the offline sync ledger: push is off by default at every layer (module switch, the contract push switch, the
-- per-provider switches and an admin-entered provider key sealed with AES-256-GCM, never stored or returned in
-- plain text), and a push payload carries IDs and type only. The doors mirror the meetings settings doors of 2120.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The guarded setting (the 2120 shape: safe reader, state, admin writer with reason + If-Match + audit)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('mobile.features', '{"enabled": false}'::jsonb,
        'Connect Mobile (9732): the full settings contract under settings, plus mirror keys. Changed only through admin_set_mobile_features.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.mobile_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'mobile.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'install_prompt', coalesce((v ->> 'install_prompt')::boolean, true),
    -- Capacitor is the one wrapper; a value stored under a retired wrapper key still reads through.
    'android_capacitor', coalesce((v ->> 'android_capacitor')::boolean, (v ->> 'android_twa')::boolean, true),
    'ios_capacitor', coalesce((v ->> 'ios_capacitor')::boolean, (v ->> 'ios_wrapper')::boolean, true),
    'settings', CASE WHEN jsonb_typeof(v -> 'settings') = 'object' THEN v -> 'settings' ELSE '{}'::jsonb END,
    -- The flat server view derived from the contract (one source), plus the provider keys' identifiers and
    -- switches, which sit beside the contract because they are server credentials configuration, not app settings.
    'kill_switch', coalesce((v -> 'settings' ->> 'killSwitch')::boolean, false),
    'offline_enabled', coalesce((v -> 'settings' -> 'offline' ->> 'enabled')::boolean, true),
    -- Offline conflict rule (settings.offline.conflictRule): manual review by default, automatic
    -- resolution off, both versions kept, user notified. An unknown stored rule reads as manual_review.
    'offline_conflict_rule', jsonb_build_object(
      'rule', CASE WHEN v -> 'settings' -> 'offline' -> 'conflictRule' ->> 'rule'
                    IN ('manual_review', 'server_wins', 'client_wins', 'last_write_wins')
                   THEN v -> 'settings' -> 'offline' -> 'conflictRule' ->> 'rule' ELSE 'manual_review' END,
      'autoResolve', coalesce((v -> 'settings' -> 'offline' -> 'conflictRule' ->> 'autoResolve')::boolean, false),
      'keepBothVersions', coalesce((v -> 'settings' -> 'offline' -> 'conflictRule' ->> 'keepBothVersions')::boolean, true),
      'notifyOnConflict', coalesce((v -> 'settings' -> 'offline' -> 'conflictRule' ->> 'notifyOnConflict')::boolean, true)),
    'bearer_write_enabled', coalesce((v -> 'settings' -> 'bearer' ->> 'writeScopeEnabled')::boolean, false),
    'max_devices_per_user', least(10, greatest(1, CASE WHEN (v -> 'settings' -> 'auth' ->> 'maxDevicesPerUser') ~ '^[0-9]+$'
      THEN (v -> 'settings' -> 'auth' ->> 'maxDevicesPerUser')::integer ELSE 3 END)),
    'push_enabled', coalesce((v -> 'settings' -> 'notifications' ->> 'pushEnabled')::boolean, true),
    'push_bundle_id', coalesce(nullif(btrim(v -> 'settings' -> 'distribution' ->> 'bundleId'), ''), 'app.sham.connect'),
    'push_apns_enabled', coalesce((v ->> 'push_apns_enabled')::boolean, false),
    'push_fcm_enabled', coalesce((v ->> 'push_fcm_enabled')::boolean, false),
    'push_apns_sandbox', coalesce((v ->> 'push_apns_sandbox')::boolean, false),
    'push_apns_team_id', coalesce(v ->> 'push_apns_team_id', ''),
    'push_apns_key_id', coalesce(v ->> 'push_apns_key_id', ''),
    'push_fcm_project_id', coalesce(v ->> 'push_fcm_project_id', '')
  );
END $$;

CREATE OR REPLACE FUNCTION public.mobile_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((public.mobile_features() ->> 'enabled')::boolean, false)
     AND NOT coalesce((public.mobile_features() ->> 'kill_switch')::boolean, false);
END $$;

CREATE OR REPLACE FUNCTION public.mobile_features_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'mobile.features';
  RETURN public.mobile_features() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('mobile.features'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_mobile_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; clean jsonb; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the Connect Mobile settings.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('mobile.features') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The Connect Mobile settings changed since they were read.'));
  END IF;
  cur := public.mobile_features();
  before := cur;
  -- merge the sent keys into the shape in force (the PUT merges, it does not replace)
  clean := cur;
  IF p_value ? 'enabled' THEN clean := jsonb_set(clean, '{enabled}', to_jsonb(coalesce((p_value ->> 'enabled')::boolean, false))); END IF;
  IF p_value ? 'install_prompt' THEN clean := jsonb_set(clean, '{install_prompt}', to_jsonb(coalesce((p_value ->> 'install_prompt')::boolean, true))); END IF;
  IF p_value ? 'android_capacitor' THEN clean := jsonb_set(clean, '{android_capacitor}', to_jsonb(coalesce((p_value ->> 'android_capacitor')::boolean, true))); END IF;
  IF p_value ? 'ios_capacitor' THEN clean := jsonb_set(clean, '{ios_capacitor}', to_jsonb(coalesce((p_value ->> 'ios_capacitor')::boolean, true))); END IF;
  -- The full contract replaces whole (the API validates its shape and locked invariants); audit carries it.
  IF jsonb_typeof(p_value -> 'settings') = 'object' THEN clean := jsonb_set(clean, '{settings}', p_value -> 'settings'); END IF;
  -- The push provider identifiers and switches merge beside the contract (validated; the keys themselves are
  -- sealed in connect_mobile_push_secrets through mobile_push_key_set, never in this setting).
  IF p_value ? 'push_apns_enabled' THEN clean := jsonb_set(clean, '{push_apns_enabled}', to_jsonb(coalesce((p_value ->> 'push_apns_enabled')::boolean, false))); END IF;
  IF p_value ? 'push_fcm_enabled' THEN clean := jsonb_set(clean, '{push_fcm_enabled}', to_jsonb(coalesce((p_value ->> 'push_fcm_enabled')::boolean, false))); END IF;
  IF p_value ? 'push_apns_sandbox' THEN clean := jsonb_set(clean, '{push_apns_sandbox}', to_jsonb(coalesce((p_value ->> 'push_apns_sandbox')::boolean, false))); END IF;
  IF p_value ? 'push_apns_team_id' THEN
    IF coalesce(p_value ->> 'push_apns_team_id', '') !~ '^[A-Za-z0-9]{0,32}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/push_apns_team_id', 'code', 'invalid', 'message', 'The APNs team id is letters and digits.'))));
    END IF;
    clean := jsonb_set(clean, '{push_apns_team_id}', to_jsonb(coalesce(p_value ->> 'push_apns_team_id', '')));
  END IF;
  IF p_value ? 'push_apns_key_id' THEN
    IF coalesce(p_value ->> 'push_apns_key_id', '') !~ '^[A-Za-z0-9]{0,32}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/push_apns_key_id', 'code', 'invalid', 'message', 'The APNs key id is letters and digits.'))));
    END IF;
    clean := jsonb_set(clean, '{push_apns_key_id}', to_jsonb(coalesce(p_value ->> 'push_apns_key_id', '')));
  END IF;
  IF p_value ? 'push_fcm_project_id' THEN
    IF coalesce(p_value ->> 'push_fcm_project_id', '') !~ '^[a-z0-9-]{0,64}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/push_fcm_project_id', 'code', 'invalid', 'message', 'The FCM project id is lower-case letters, digits and dashes.'))));
    END IF;
    clean := jsonb_set(clean, '{push_fcm_project_id}', to_jsonb(coalesce(p_value ->> 'push_fcm_project_id', '')));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'mobile.features';
  PERFORM public.log_audit_write('mobile_features_update', 'setting', 'mobile.features', before, clean, btrim(p_reason));
  RETURN public.mobile_features_state();
END $$;

-- Ownership: the doors belong to the definer role (0166 pattern, as 2120).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mobile_features()', 'mobile_open()', 'mobile_features_state()', 'admin_set_mobile_features(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The device token registry, the sealed provider keys and the offline sync ledger
-- ---------------------------------------------------------------------------------------------------------------------
-- One row per registered device. A person sees and changes only their own rows (RLS plus definer doors); the push token
-- itself is never returned by any door. Revoked rows stay for the audit trail; the sender only reads active rows.
CREATE TABLE IF NOT EXISTS public.connect_mobile_devices (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  device_id            text NOT NULL CHECK (char_length(device_id) BETWEEN 1 AND 128),
  platform             text NOT NULL CHECK (platform IN ('ios', 'android')),
  push_token           text NOT NULL CHECK (char_length(push_token) BETWEEN 16 AND 512),
  app_version          text CHECK (app_version IS NULL OR char_length(app_version) <= 32),
  locale               text CHECK (locale IS NULL OR char_length(locale) <= 16),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  last_seen_at         timestamptz NOT NULL DEFAULT now(),
  last_notification_at timestamptz NOT NULL DEFAULT now(),
  last_pushed_at       timestamptz,
  failed_count         integer NOT NULL DEFAULT 0,
  revoked_at           timestamptz,
  UNIQUE (user_id, device_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS connect_mobile_devices_token_active
  ON public.connect_mobile_devices (push_token) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS connect_mobile_devices_user ON public.connect_mobile_devices (user_id) WHERE revoked_at IS NULL;

ALTER TABLE public.connect_mobile_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_mobile_devices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.connect_mobile_devices;
CREATE POLICY rls_select ON public.connect_mobile_devices FOR SELECT USING (user_id = public.app_actor());

-- The provider keys an admin enters (APNs .p8, FCM service account). The API seals each key with AES-256-GCM before it
-- reaches this table and unseals it only inside the sender; no door returns a key, sealed or plain, to a person.
CREATE TABLE IF NOT EXISTS public.connect_mobile_push_secrets (
  provider   text PRIMARY KEY CHECK (provider IN ('apns', 'fcm')),
  sealed     text NOT NULL CHECK (char_length(sealed) BETWEEN 20 AND 20000),
  updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connect_mobile_push_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_mobile_push_secrets FORCE ROW LEVEL SECURITY;

-- The offline sync ledger: one row per client action id (the idempotency key), so a replay returns the first answer.
-- Approvals and security changes are never executed from the queue (attention, online-only), exactly as sync.ts rules.
CREATE TABLE IF NOT EXISTS public.connect_mobile_sync_actions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  client_action_id text NOT NULL CHECK (char_length(client_action_id) BETWEEN 1 AND 128),
  kind             text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 80),
  group_id         text CHECK (group_id IS NULL OR char_length(group_id) <= 128),
  state            text NOT NULL CHECK (state IN ('done', 'attention')),
  reason           text CHECK (reason IS NULL OR char_length(reason) <= 80),
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_action_id)
);
ALTER TABLE public.connect_mobile_sync_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_mobile_sync_actions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.connect_mobile_sync_actions;
CREATE POLICY rls_select ON public.connect_mobile_sync_actions FOR SELECT USING (user_id = public.app_actor());

-- The module must be on and the kill switch off for every device and sync door. The kill switch preserves the
-- registry, the briefcase and the queue; it only stops new work.
CREATE OR REPLACE FUNCTION public.mobile_require_open() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  f := public.mobile_features();
  IF NOT coalesce((f ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Connect Mobile is switched off.'));
  END IF;
  IF coalesce((f ->> 'kill_switch')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Connect Mobile is stopped by the emergency switch.'));
  END IF;
  RETURN f;
END $$;

-- Register (or refresh) this device for push. The same token on another row is revoked there first (one token, one
-- device), and the per-person device cap of the settings is enforced for a new device.
CREATE OR REPLACE FUNCTION public.mobile_device_register(p_device_id text, p_platform text, p_push_token text, p_app_version text, p_locale text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); f jsonb; v_id uuid; v_new boolean;
BEGIN
  f := public.mobile_require_open();
  IF p_platform NOT IN ('ios', 'android') OR char_length(coalesce(p_device_id, '')) NOT BETWEEN 1 AND 128
     OR char_length(coalesce(p_push_token, '')) NOT BETWEEN 16 AND 512 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/device', 'code', 'invalid', 'message', 'A device id, a platform (ios or android) and a push token are required.'))));
  END IF;
  v_new := NOT EXISTS (SELECT 1 FROM public.connect_mobile_devices d
                       WHERE d.user_id = v_actor AND d.device_id = p_device_id AND d.revoked_at IS NULL);
  IF v_new AND (SELECT count(*) FROM public.connect_mobile_devices d WHERE d.user_id = v_actor AND d.revoked_at IS NULL)
               >= coalesce((f ->> 'max_devices_per_user')::integer, 3) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/device_id', 'code', 'invalid', 'message', 'The device limit for this account is reached. Remove a device first.'))));
  END IF;
  UPDATE public.connect_mobile_devices SET revoked_at = now(), updated_at = now()
   WHERE push_token = p_push_token AND revoked_at IS NULL AND NOT (user_id = v_actor AND device_id = p_device_id);
  INSERT INTO public.connect_mobile_devices (user_id, device_id, platform, push_token, app_version, locale)
  VALUES (v_actor, p_device_id, p_platform, p_push_token, left(p_app_version, 32), left(p_locale, 16))
  ON CONFLICT (user_id, device_id) DO UPDATE SET platform = EXCLUDED.platform, push_token = EXCLUDED.push_token,
    app_version = EXCLUDED.app_version, locale = EXCLUDED.locale, revoked_at = NULL, failed_count = 0,
    last_seen_at = now(), updated_at = now()
  RETURNING id INTO v_id;
  PERFORM public.log_audit_write('connect_mobile_device_register', 'connect_mobile_device', p_device_id, NULL,
    jsonb_build_object('platform', p_platform, 'app_version', left(p_app_version, 32)), NULL);
  RETURN jsonb_build_object('id', v_id, 'device_id', p_device_id, 'platform', p_platform,
    'count', (SELECT count(*) FROM public.connect_mobile_devices d WHERE d.user_id = v_actor AND d.revoked_at IS NULL));
END $$;

-- Unregister this device (own row only). The row stays, revoked, for the audit trail.
CREATE OR REPLACE FUNCTION public.mobile_device_unregister(p_device_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); v_n integer;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.connect_mobile_devices SET revoked_at = now(), updated_at = now()
   WHERE user_id = v_actor AND device_id = p_device_id AND revoked_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    PERFORM public.log_audit_write('connect_mobile_device_unregister', 'connect_mobile_device', p_device_id, NULL,
      jsonb_build_object('removed', v_n), NULL);
  END IF;
  RETURN jsonb_build_object('removed', v_n,
    'count', (SELECT count(*) FROM public.connect_mobile_devices d WHERE d.user_id = v_actor AND d.revoked_at IS NULL));
END $$;

-- My registered devices. The push token is never returned.
CREATE OR REPLACE FUNCTION public.mobile_my_devices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'device_id', d.device_id, 'platform', d.platform,
             'app_version', d.app_version, 'locale', d.locale, 'last_seen_at', d.last_seen_at,
             'last_pushed_at', d.last_pushed_at) ORDER BY d.created_at)
    FROM public.connect_mobile_devices d WHERE d.user_id = v_actor AND d.revoked_at IS NULL), '[]'::jsonb));
END $$;

-- The admin gate of the push keys: the same people who change the Connect Mobile settings.
CREATE OR REPLACE FUNCTION public.mobile_require_settings_admin() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the Connect Mobile push keys.'));
  END IF;
END $$;

-- Which provider keys are entered. Booleans and who/when only; never a key.
CREATE OR REPLACE FUNCTION public.mobile_push_keys_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_require_settings_admin();
  RETURN jsonb_build_object(
    'apns_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'apns'),
    'fcm_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'fcm'),
    'updated_at', (SELECT max(updated_at) FROM public.connect_mobile_push_secrets),
    'can_edit', true);
END $$;

-- Enter (or clear, with p_sealed NULL) a provider key. The API seals it before this door; the audit row records only
-- that a key was entered or cleared, never any part of it.
CREATE OR REPLACE FUNCTION public.mobile_push_key_set(p_provider text, p_sealed text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_before boolean;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_provider NOT IN ('apns', 'fcm') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/provider', 'code', 'invalid', 'message', 'provider is apns or fcm.'))));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  v_before := EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = p_provider);
  IF p_sealed IS NULL THEN
    DELETE FROM public.connect_mobile_push_secrets WHERE provider = p_provider;
  ELSE
    INSERT INTO public.connect_mobile_push_secrets (provider, sealed, updated_by, updated_at)
    VALUES (p_provider, p_sealed, public.app_actor(), now())
    ON CONFLICT (provider) DO UPDATE SET sealed = EXCLUDED.sealed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  PERFORM public.log_audit_write('connect_mobile_push_key_update', 'setting', 'mobile.push.' || p_provider,
    jsonb_build_object('configured', v_before), jsonb_build_object('configured', p_sealed IS NOT NULL), btrim(p_reason));
  RETURN public.mobile_push_keys_state();
END $$;

-- For the sender job only (signed connect_mobile_push context): the sealed keys, unsealed inside the API process.
CREATE OR REPLACE FUNCTION public.mobile_push_secrets_for_sender() RETURNS TABLE (provider text, sealed text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connect_mobile_push' THEN
    RAISE EXCEPTION 'mobile_push_secrets_for_sender: the signed connect_mobile_push job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT s.provider, s.sealed FROM public.connect_mobile_push_secrets s;
END $$;

-- The sender configuration (no secrets, no actor): read by the job before every pass.
CREATE OR REPLACE FUNCTION public.mobile_push_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connect_mobile_push' THEN
    RAISE EXCEPTION 'mobile_push_config: the signed connect_mobile_push job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'mobile.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'kill_switch', coalesce((v -> 'settings' ->> 'killSwitch')::boolean, false),
    'push_enabled', coalesce((v -> 'settings' -> 'notifications' ->> 'pushEnabled')::boolean, true),
    'push_apns_enabled', coalesce((v ->> 'push_apns_enabled')::boolean, false),
    'push_fcm_enabled', coalesce((v ->> 'push_fcm_enabled')::boolean, false),
    'push_apns_sandbox', coalesce((v ->> 'push_apns_sandbox')::boolean, false),
    'push_apns_team_id', coalesce(v ->> 'push_apns_team_id', ''),
    'push_apns_key_id', coalesce(v ->> 'push_apns_key_id', ''),
    'push_fcm_project_id', coalesce(v ->> 'push_fcm_project_id', ''),
    'push_bundle_id', coalesce(nullif(btrim(v -> 'settings' -> 'distribution' ->> 'bundleId'), ''), 'app.sham.connect'));
END $$;

-- For the sender job: active devices whose person has new unread in-app notifications (the central notifications
-- unit) newer than the device cursor. Quiet hours hold the push (the cursor keeps it for when quiet ends) unless a
-- mandatory kind waits, exactly as the browser push due door. IDs and kind only, never title or body.
CREATE OR REPLACE FUNCTION public.mobile_push_due(p_limit integer)
RETURNS TABLE (device_row_id uuid, platform text, push_token text, newest timestamptz, n integer, kind text, notification_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connect_mobile_push' THEN
    RAISE EXCEPTION 'mobile_push_due: the signed connect_mobile_push job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  cfg := public.mobile_push_config();
  IF NOT (coalesce((cfg ->> 'enabled')::boolean, false) AND NOT coalesce((cfg ->> 'kill_switch')::boolean, false)
          AND coalesce((cfg ->> 'push_enabled')::boolean, false)) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT d.id, d.platform, d.push_token, max(n.created_at), count(*)::int,
         (array_agg(n.kind ORDER BY n.created_at DESC, n.id DESC))[1],
         (array_agg(n.id ORDER BY n.created_at DESC, n.id DESC))[1]
  FROM public.connect_mobile_devices d
  JOIN public.users u ON u.id = d.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL AND u.status = 'active'
  JOIN public.notifications n ON n.user_id = d.user_id AND n.channel = 'in_app' AND n.read_at IS NULL
       AND n.created_at > d.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until <= now())
       AND (NOT public.notif_user_quiet(d.user_id) OR public.notif_kind_mandatory(n.kind))
  WHERE d.revoked_at IS NULL
    AND ((d.platform = 'ios' AND coalesce((cfg ->> 'push_apns_enabled')::boolean, false))
      OR (d.platform = 'android' AND coalesce((cfg ->> 'push_fcm_enabled')::boolean, false)))
  GROUP BY d.id, d.platform, d.push_token
  ORDER BY min(n.created_at) LIMIT greatest(1, least(coalesce(p_limit, 50), 200));
END $$;

-- For the sender job: the result of one push. ok moves the cursor; gone (APNs 410 / FCM unregistered) revokes the
-- device; any other failure counts and revokes after 10.
CREATE OR REPLACE FUNCTION public.mobile_push_mark(p_device uuid, p_up_to timestamptz, p_outcome text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connect_mobile_push' THEN
    RAISE EXCEPTION 'mobile_push_mark: the signed connect_mobile_push job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_outcome NOT IN ('ok', 'gone', 'failed') THEN RAISE EXCEPTION 'mobile_push_mark: bad outcome'; END IF;
  IF p_outcome = 'ok' THEN
    UPDATE public.connect_mobile_devices SET last_notification_at = p_up_to, last_pushed_at = now(), failed_count = 0, updated_at = now() WHERE id = p_device;
  ELSIF p_outcome = 'gone' THEN
    UPDATE public.connect_mobile_devices SET revoked_at = now(), updated_at = now() WHERE id = p_device AND revoked_at IS NULL;
  ELSE
    UPDATE public.connect_mobile_devices SET failed_count = failed_count + 1, updated_at = now() WHERE id = p_device;
    UPDATE public.connect_mobile_devices SET revoked_at = now(), updated_at = now() WHERE id = p_device AND failed_count >= 10 AND revoked_at IS NULL;
  END IF;
END $$;

-- One queued offline action. Idempotent on (person, client action id): a replay returns the first answer and does
-- nothing twice. Approvals and security changes are attention/online_only, never executed from the queue. The kinds
-- the server executes are notification_read (own inbox row of the central notifications unit) and device_heartbeat;
-- any other kind is attention/unknown_kind, never a silent drop.
CREATE OR REPLACE FUNCTION public.mobile_sync_action(p_client_action_id text, p_kind text, p_group_id text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); f jsonb; old public.connect_mobile_sync_actions%ROWTYPE;
        v_state text; v_reason text; v_nid uuid;
BEGIN
  f := public.mobile_require_open();
  IF NOT coalesce((f ->> 'offline_enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Offline work is switched off.'));
  END IF;
  IF char_length(coalesce(p_client_action_id, '')) NOT BETWEEN 1 AND 128
     OR char_length(coalesce(p_kind, '')) NOT BETWEEN 1 AND 80
     OR jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) <> 'object'
     OR pg_column_size(coalesce(p_payload, '{}'::jsonb)) > 65536 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/action', 'code', 'invalid', 'message', 'A client action id, a kind and an object payload of at most 64 KB are required.'))));
  END IF;
  SELECT * INTO old FROM public.connect_mobile_sync_actions
   WHERE user_id = v_actor AND client_action_id = p_client_action_id;
  IF old.id IS NOT NULL THEN
    RETURN jsonb_build_object('id', old.client_action_id, 'kind', old.kind, 'state', old.state,
      'reason', old.reason, 'replayed', true);
  END IF;
  IF p_kind IN ('approval_decide', 'role_change', 'security_setting_change', 'project_membership_change') THEN
    v_state := 'attention'; v_reason := 'online_only';
  ELSIF p_kind = 'notification_read' THEN
    BEGIN
      v_nid := (p_payload ->> 'notification_id')::uuid;
    EXCEPTION WHEN others THEN
      v_nid := NULL;
    END;
    IF v_nid IS NULL THEN
      v_state := 'attention'; v_reason := 'invalid_payload';
    ELSE
      UPDATE public.notifications SET read_at = coalesce(read_at, now())
       WHERE id = v_nid AND user_id = v_actor AND channel = 'in_app';
      IF FOUND THEN v_state := 'done'; v_reason := NULL;
      ELSE v_state := 'attention'; v_reason := 'not_found'; END IF;
    END IF;
  ELSIF p_kind = 'device_heartbeat' THEN
    UPDATE public.connect_mobile_devices SET last_seen_at = now(), updated_at = now()
     WHERE user_id = v_actor AND device_id = (p_payload ->> 'device_id') AND revoked_at IS NULL;
    v_state := 'done'; v_reason := NULL;
  ELSE
    v_state := 'attention'; v_reason := 'unknown_kind';
  END IF;
  INSERT INTO public.connect_mobile_sync_actions (user_id, client_action_id, kind, group_id, state, reason, payload)
  VALUES (v_actor, p_client_action_id, p_kind, left(p_group_id, 128), v_state, v_reason, coalesce(p_payload, '{}'::jsonb))
  ON CONFLICT (user_id, client_action_id) DO NOTHING;
  PERFORM public.log_audit_write('connect_mobile_sync_action', 'connect_mobile_sync_action', p_client_action_id, NULL,
    jsonb_build_object('kind', p_kind, 'state', v_state, 'reason', v_reason), NULL);
  RETURN jsonb_build_object('id', p_client_action_id, 'kind', p_kind, 'state', v_state, 'reason', v_reason, 'replayed', false);
END $$;

-- The bearer write scope of the mobile contract (connect-mobile.write) joins the personal-token scope list; the API
-- narrows it to the sync and push-registration writes only, and the bearer_write_enabled switch (off by default)
-- gates it. Every existing scope stays.
CREATE OR REPLACE FUNCTION public.api_token_scopes() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['sites:read', 'registers:read', 'dashboard:read', 'reports:read', 'warehouse:read', 'as_built:read', 'reports:bi_read', 'connect-mobile.write']::text[];
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'mobile_require_open()', 'mobile_device_register(text,text,text,text,text)', 'mobile_device_unregister(text)',
    'mobile_my_devices()', 'mobile_require_settings_admin()', 'mobile_push_keys_state()',
    'mobile_push_key_set(text,text,text)', 'mobile_push_secrets_for_sender()', 'mobile_push_config()',
    'mobile_push_due(integer)', 'mobile_push_mark(uuid,timestamptz,text)',
    'mobile_sync_action(text,text,text,jsonb)', 'api_token_scopes()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
  ALTER TABLE public.connect_mobile_devices OWNER TO pmis_definer;
  ALTER TABLE public.connect_mobile_push_secrets OWNER TO pmis_definer;
  ALTER TABLE public.connect_mobile_sync_actions OWNER TO pmis_definer;
  -- mobile_sync_action (owner pmis_definer) marks the actor's own notification read; notifications UPDATE is
  -- otherwise revoked from the app roles, so the definer gets the one column. The rls_update policy on
  -- notifications (user_id = app_actor()) still limits it to the actor's own row.
  GRANT UPDATE (read_at) ON public.notifications TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.connect_mobile_devices, public.connect_mobile_sync_actions TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.connect_mobile_devices, public.connect_mobile_sync_actions FROM sham_app, pmis_app;
    REVOKE ALL ON public.connect_mobile_push_secrets FROM sham_app, pmis_app;
  END IF;
END $$;

-- Data reset coverage: the device registry and the sealed provider keys are identity and configuration state, and the
-- sync ledger is the idempotency record of work already answered, so KEEP (the 0256 pattern, patched in place).
DO $$
DECLARE def text; marker text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH marker IN ARRAY ARRAY['connect_mobile_devices', 'connect_mobile_push_secrets', 'connect_mobile_sync_actions'] LOOP
    IF position(marker IN def) = 0 THEN
      IF position($q$'local_credentials',$q$ IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
      def := replace(def, $q$'local_credentials',$q$, $q$'local_credentials', '$q$ || marker || $q$',$q$);
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.connect_mobile_devices, public.connect_mobile_push_secrets, public.connect_mobile_sync_actions TO pmis_reset_owner';
  END IF;
END $$;

-- App Marketplace registration: the Connect Mobile cards
-- (mobile:connect-mobile-android, package types apk/aab;
-- mobile:connect-mobile-ios, package type ipa) own the mobile.features
-- setting, so a release settings snapshot may carry it for rollback.
CREATE OR REPLACE FUNCTION public.marketplace_snapshot_key_allowed(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT p_key IN ('weather.config', 'documents.ocr_enabled', 'mobile.features')
$$;

-- The download door: the latest enabled, scan-passed release of each Connect
-- Mobile card, for every signed-in user while Connect Mobile is open (module
-- on, kill switch off). Android also needs the direct-download setting unless
-- the caller is a settings admin previewing before the switches are on. The
-- admin records and enables releases from Settings > Screens > Marketplace
-- approvals and turns the module on in Settings > Connect > Mobile; no SQL.
CREATE OR REPLACE FUNCTION public.mobile_app_releases() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_admin boolean; v_open boolean; v_direct boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  v_admin := coalesce(public.app_actor_is_admin('admin.settings', 'view'), false);
  v_open := public.mobile_open();
  v_direct := coalesce((public.mobile_features() -> 'settings' -> 'distribution' ->> 'directDownloadEnabled')::boolean, false);
  IF NOT (v_open OR v_admin) THEN RETURN jsonb_build_object('items', '[]'::jsonb); END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(item ORDER BY item ->> 'card_key') FROM (
      SELECT DISTINCT ON (r.card_key) jsonb_build_object(
        'card_key', r.card_key, 'version', r.version, 'fingerprint', r.fingerprint,
        'changelog_en', r.changelog_en, 'changelog_ar', r.changelog_ar,
        'scan_status', r.scan_status, 'enabled', r.enabled) AS item
      FROM public.marketplace_releases r
      WHERE r.enabled AND r.scan_status = 'scan_pass'
        AND r.card_key IN ('mobile:connect-mobile-android', 'mobile:connect-mobile-ios')
        AND (v_admin OR r.card_key <> 'mobile:connect-mobile-android' OR v_direct)
      ORDER BY r.card_key, r.released_at DESC
    ) latest), '[]'::jsonb));
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.mobile_app_releases() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.mobile_app_releases() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.mobile_app_releases() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.mobile_app_releases() TO pmis_app;
  END IF;
END $$;

-- Settings registry declaration (architecture P8: mobile displays over the settings registry).
-- When the central registry (9639/9640, #3907) is present, mobile.features is declared once there:
-- object kind, off-by-default {"enabled": false}, owner door admin_set_mobile_features, screen
-- Settings > Connect > Mobile (which carries the full contract incl. the server address:
-- server.productionUrl, https origin only, empty by default; server.apiPath; the runtime
-- override switch, off by default). Global scope only; reason + step-up + confirm, matching the
-- owner door. ON CONFLICT DO NOTHING, so an administrator's own registration is never overwritten.
-- When the registry has not landed yet this is a no-op and the key is declared by the registry
-- migration set instead; the value and its door are unchanged either way.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'scopes') THEN
    EXECUTE $sql$
      INSERT INTO public.settings_registry
        (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
        ('mobile.features', 'mobile', 'object', '{"enabled": false}'::jsonb, 'admin_set_mobile_features', '/settings/connect/mobile',
         'Connect Mobile (9732): the full settings contract under settings, plus mirror keys. Off by default. Includes the server address (server.productionUrl, https origin only, empty by default; server.apiPath; runtime override off by default), distribution, auth/device, offline, Connect, employee services, push, capture, location, accessibility, lifecycle, bearer scope, attendance and release settings. Changed only through admin_set_mobile_features with a reason and a step-up.',
         'connect mobile (9732): declared in the central settings registry, displayed over the registry', now(), ARRAY['global'],
         '{"required_keys":["enabled"]}'::jsonb,
         '{"control":"json","section":"connect/mobile","label_en":"Connect Mobile settings","label_ar":"إعدادات Connect Mobile","order":100}'::jsonb,
         '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
         '[{"surface":"web","route":"/admin/settings/connect/mobile","en":"Connect Mobile settings screen","ar":"شاشة إعدادات Connect Mobile"},{"surface":"mobile","route":"/connect/mobile","en":"Connect Mobile app","ar":"تطبيق Connect Mobile"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
      ON CONFLICT (key) DO NOTHING
    $sql$;
  ELSE
    EXECUTE $sql$
      INSERT INTO public.settings_registry
        (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
        ('mobile.features', 'mobile', 'object', '{"enabled": false}'::jsonb, 'admin_set_mobile_features', '/settings/connect/mobile',
         'Connect Mobile (9732): the full settings contract under settings, plus mirror keys. Off by default. Changed only through admin_set_mobile_features.',
         'connect mobile (9732): declared in the central settings registry, displayed over the registry', now())
      ON CONFLICT (key) DO NOTHING
    $sql$;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Android signing-key generation record (Settings > Connect > Mobile, release settings)
-- The admin generates the Android release keystore from the settings screen and downloads it once, for
-- distribution through the system's own App Marketplace. The keystore and its password are never stored: the
-- API generates the file in memory and calls this door BEFORE returning it, and the door keeps only the
-- certificate SHA-256 fingerprint, the alias and the generation time in the release settings, with an audit
-- row. Generation is refused unless release.android.keyGeneration.enabled is on in the stored contract
-- (settings.release.android.keyGeneration), so the switch the admin sees is the switch that gates it.
-- When keyGeneration.notifyOnGenerate is on and the central notifications engine (4919: notify_emit +
-- notify_admin_ids) is present, the System Admins get one central notification carrying the fingerprint only;
-- when the engine is absent the record still succeeds and the notice is skipped.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mobile_signing_key_record(p_alias text, p_fingerprint text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; after jsonb; v_generated_at text; v_fingerprint text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings generates the Android signing key.'));
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_alias IS NULL OR p_alias !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/alias', 'code', 'invalid', 'message', 'The keystore alias is letters, digits, dot, dash and underscore, up to 100 characters.'))));
  END IF;
  v_fingerprint := upper(btrim(coalesce(p_fingerprint, '')));
  IF v_fingerprint !~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/fingerprint', 'code', 'invalid', 'message', 'The signing certificate fingerprint is a SHA-256 fingerprint (32 colon-separated hex bytes).'))));
  END IF;
  SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'mobile.features' FOR UPDATE;
  IF jsonb_typeof(cur) <> 'object' THEN cur := '{}'::jsonb; END IF;
  IF coalesce((cur -> 'settings' -> 'release' -> 'android' -> 'keyGeneration' ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/release/android/keyGeneration/enabled', 'code', 'invalid', 'message', 'Android signing-key generation is switched off.'))));
  END IF;
  v_generated_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  after := cur;
  after := jsonb_set(after, '{settings,release,android,signingCertSha256}', to_jsonb(v_fingerprint), true);
  after := jsonb_set(after, '{settings,release,android,keystoreAlias}', to_jsonb(p_alias), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,lastGeneratedAt}', to_jsonb(v_generated_at), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,lastFingerprint}', to_jsonb(v_fingerprint), true);
  UPDATE public.settings SET value = after, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'mobile.features';
  -- Audit carries the fingerprint and alias only; the keystore and its password never reach the database.
  PERFORM public.log_audit_write('connect_mobile_signing_key_generated', 'setting', 'mobile.features', cur, after, btrim(p_reason));
  IF coalesce((cur -> 'settings' -> 'release' -> 'android' -> 'keyGeneration' ->> 'notifyOnGenerate')::boolean, false)
     AND to_regprocedure('public.notify_emit(uuid[],text,text,text,text,uuid,integer,text,text,interval)') IS NOT NULL
     AND to_regprocedure('public.notify_admin_ids()') IS NOT NULL THEN
    EXECUTE 'SELECT public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), $1, $2, $3, $4, NULL, NULL, NULL, ''none'', NULL)'
      USING 'connect_mobile_signing_key_generated',
            'Android signing key generated',
            'A new Android release signing key was generated from the Connect Mobile settings. Certificate SHA-256: ' || v_fingerprint,
            '/settings/connect/mobile';
  END IF;
  RETURN jsonb_build_object('alias', p_alias, 'fingerprint', v_fingerprint, 'generated_at', v_generated_at);
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.mobile_signing_key_record(text,text,text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.mobile_signing_key_record(text,text,text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.mobile_signing_key_record(text,text,text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.mobile_signing_key_record(text,text,text) TO pmis_app;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The one persisted Android signing key (Settings > Connect > Mobile, release settings)
-- The admin enters the signing key ONCE — generated in-system or an existing PKCS#12 keystore imported — and
-- it persists here, sealed by the API with AES-256-GCM (the push-secrets pattern), so the same key signs
-- every build and every update. Only the public alias, certificate SHA-256 fingerprint, serial and source
-- are readable (mobile_signing_key_state); the sealed envelope leaves only through the admin-only
-- mobile_signing_key_sealed door, for re-download / export to the build secrets. Replacing the key with a
-- different fingerprint is an explicit admin action: without p_confirm_change the store door refuses with a
-- warning, because a different signing key breaks updates for installed apps. The store door also mirrors
-- the public facts into the release settings (signingCertSha256, keystoreAlias,
-- keyGeneration.lastFingerprint/lastSerial/source/persisted/persistedAt); the audit row carries fingerprint
-- and serial only. mobile_signing_key_record above stays for compatibility; the service stores through
-- mobile_signing_key_store.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.connect_mobile_signing_secret (
  id          boolean PRIMARY KEY CHECK (id),
  sealed      text NOT NULL CHECK (char_length(sealed) BETWEEN 20 AND 200000),
  alias       text NOT NULL CHECK (alias ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$'),
  serial      text NOT NULL CHECK (serial ~ '^[0-9A-F]{2,64}$'),
  source      text NOT NULL CHECK (source IN ('generated', 'imported')),
  updated_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connect_mobile_signing_secret ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_mobile_signing_secret FORCE ROW LEVEL SECURITY;

-- The persisted signing key's public state: alias, fingerprint, serial, source and when it was entered.
-- Never the sealed envelope.
CREATE OR REPLACE FUNCTION public.mobile_signing_key_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.connect_mobile_signing_secret%ROWTYPE;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  SELECT * INTO r FROM public.connect_mobile_signing_secret WHERE id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('persisted', false, 'alias', NULL, 'fingerprint', NULL, 'serial', NULL,
      'source', NULL, 'updated_at', NULL, 'can_edit', true);
  END IF;
  RETURN jsonb_build_object('persisted', true, 'alias', r.alias, 'fingerprint', r.fingerprint,
    'serial', r.serial, 'source', r.source, 'updated_at', r.updated_at, 'can_edit', true);
END $$;

-- Enter (or explicitly replace) the one signing key. The API seals the keystore before this door. A
-- different fingerprint than the persisted one needs p_confirm_change, after the admin is warned that
-- changing the signing key breaks updates.
CREATE OR REPLACE FUNCTION public.mobile_signing_key_store(
  p_sealed text, p_alias text, p_fingerprint text, p_serial text, p_source text, p_reason text,
  p_confirm_change boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; after jsonb; v_now text; v_fingerprint text; v_serial text;
  v_before_fingerprint text; v_before_serial text;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_alias IS NULL OR p_alias !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/alias', 'code', 'invalid', 'message', 'The keystore alias is letters, digits, dot, dash and underscore, up to 100 characters.'))));
  END IF;
  v_fingerprint := upper(btrim(coalesce(p_fingerprint, '')));
  IF v_fingerprint !~ '^([0-9A-F]{2}:){31}[0-9A-F]{2}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/fingerprint', 'code', 'invalid', 'message', 'The signing certificate fingerprint is a SHA-256 fingerprint (32 colon-separated hex bytes).'))));
  END IF;
  v_serial := upper(btrim(coalesce(p_serial, '')));
  IF v_serial !~ '^[0-9A-F]{2,64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/serial', 'code', 'invalid', 'message', 'The signing certificate serial is hex.'))));
  END IF;
  IF p_source NOT IN ('generated', 'imported') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/source', 'code', 'invalid', 'message', 'source is generated or imported.'))));
  END IF;
  IF p_sealed IS NULL OR char_length(p_sealed) NOT BETWEEN 20 AND 200000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/sealed', 'code', 'invalid', 'message', 'The sealed signing key is missing.'))));
  END IF;
  SELECT fingerprint, serial INTO v_before_fingerprint, v_before_serial
    FROM public.connect_mobile_signing_secret WHERE id FOR UPDATE;
  IF v_before_fingerprint IS NOT NULL AND v_before_fingerprint <> v_fingerprint
     AND coalesce(p_confirm_change, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'signing key change breaks updates: installed apps only accept updates signed with the current key. Explicit confirmation is required to replace it.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/confirmChange', 'code', 'invalid',
        'message', 'signing key change breaks updates; explicit confirmation required'))));
  END IF;
  INSERT INTO public.connect_mobile_signing_secret (id, sealed, alias, fingerprint, serial, source, updated_by, updated_at)
  VALUES (true, p_sealed, p_alias, v_fingerprint, v_serial, p_source, public.app_actor(), clock_timestamp())
  ON CONFLICT (id) DO UPDATE SET sealed = EXCLUDED.sealed, alias = EXCLUDED.alias,
    fingerprint = EXCLUDED.fingerprint, serial = EXCLUDED.serial, source = EXCLUDED.source,
    updated_by = EXCLUDED.updated_by, updated_at = clock_timestamp();
  -- Mirror the public facts into the release settings, creating the nested objects when absent.
  SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'mobile.features' FOR UPDATE;
  IF jsonb_typeof(cur) <> 'object' THEN cur := '{}'::jsonb; END IF;
  after := cur;
  after := jsonb_set(after, '{settings}', coalesce(after -> 'settings', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release}', coalesce(after -> 'settings' -> 'release', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release,android}', coalesce(after -> 'settings' -> 'release' -> 'android', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration}',
    coalesce(after -> 'settings' -> 'release' -> 'android' -> 'keyGeneration', '{}'::jsonb), true);
  v_now := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  after := jsonb_set(after, '{settings,release,android,signingCertSha256}', to_jsonb(v_fingerprint), true);
  after := jsonb_set(after, '{settings,release,android,keystoreAlias}', to_jsonb(p_alias), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,lastFingerprint}', to_jsonb(v_fingerprint), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,lastSerial}', to_jsonb(v_serial), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,source}', to_jsonb(p_source), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,persisted}', 'true'::jsonb, true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,persistedAt}', to_jsonb(v_now), true);
  IF p_source = 'generated' THEN
    after := jsonb_set(after, '{settings,release,android,keyGeneration,lastGeneratedAt}', to_jsonb(v_now), true);
  END IF;
  UPDATE public.settings SET value = after, updated_by = public.app_actor(), updated_at = clock_timestamp()
    WHERE key = 'mobile.features';
  -- Audit carries fingerprint and serial only; the sealed keystore never enters the audit row.
  PERFORM public.log_audit_write('connect_mobile_signing_key_stored', 'setting', 'mobile.features',
    jsonb_build_object('fingerprint', v_before_fingerprint, 'serial', v_before_serial),
    jsonb_build_object('fingerprint', v_fingerprint, 'serial', v_serial), btrim(p_reason));
  IF coalesce((cur -> 'settings' -> 'release' -> 'android' -> 'keyGeneration' ->> 'notifyOnGenerate')::boolean, false)
     AND to_regprocedure('public.notify_emit(uuid[],text,text,text,text,uuid,integer,text,text,interval)') IS NOT NULL
     AND to_regprocedure('public.notify_admin_ids()') IS NOT NULL THEN
    EXECUTE 'SELECT public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), $1, $2, $3, $4, NULL, NULL, NULL, ''none'', NULL)'
      USING 'connect_mobile_signing_key_stored',
            'Android signing key entered',
            'The Android release signing key was entered (' || p_source || ') in the Connect Mobile settings and persists for every build. Certificate SHA-256: ' || v_fingerprint,
            '/settings/connect/mobile';
  END IF;
  RETURN public.mobile_signing_key_state();
END $$;

-- Admin-only: the sealed envelope, for re-download / export to the build secrets. The API unseals it after
-- a step-up; no other door returns it.
CREATE OR REPLACE FUNCTION public.mobile_signing_key_sealed() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.connect_mobile_signing_secret%ROWTYPE;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  SELECT * INTO r FROM public.connect_mobile_signing_secret WHERE id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('persisted', false, 'sealed', NULL, 'alias', NULL, 'fingerprint', NULL,
      'serial', NULL, 'source', NULL);
  END IF;
  RETURN jsonb_build_object('persisted', true, 'sealed', r.sealed, 'alias', r.alias,
    'fingerprint', r.fingerprint, 'serial', r.serial, 'source', r.source);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mobile_signing_key_store(text,text,text,text,text,text,boolean)',
    'mobile_signing_key_state()', 'mobile_signing_key_sealed()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
  ALTER TABLE public.connect_mobile_signing_secret OWNER TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.connect_mobile_signing_secret FROM sham_app, pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.connect_mobile_signing_secret TO pmis_reset_owner';
  END IF;
END $$;

-- Data reset coverage: the persisted signing key is identity/configuration state, so KEEP it like the sealed
-- provider keys (the 0256 pattern, patched in place).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_mobile_signing_secret' IN def) = 0 THEN
    IF position($q$'local_credentials',$q$ IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
    def := replace(def, $q$'local_credentials',$q$, $q$'local_credentials', 'connect_mobile_signing_secret',$q$);
    EXECUTE def;
  END IF;
END $$;
