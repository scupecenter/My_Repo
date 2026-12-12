-- 9732: Connect Mobile settings doors (contract 0.15.9732).
-- The Connect Mobile module (full manifest, icons and the one Capacitor native wrapper: Android APK/AAB, iOS IPA,
-- bundle id app.sham.connect, marketplace cards mobile:connect-mobile-android / mobile:connect-mobile-ios) sits
-- behind mobile.features (off by default). The full settings contract (communication, employee services,
-- auth/device, offline, capture, location, Arabic/English/RTL, kill switch, push, bearer-token scope,
-- distribution) is stored whole under mobile.features.settings and edited from the one Settings > Connect >
-- Mobile screen; enabled / install_prompt / android_capacitor / ios_capacitor mirror the contract fields the
-- manifest and install doors read. No tables: the setting rides the settings table, so the data reset plan and
-- the reset-owner grant list are untouched. The doors mirror the meetings settings doors of 2120.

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
    'settings', CASE WHEN jsonb_typeof(v -> 'settings') = 'object' THEN v -> 'settings' ELSE '{}'::jsonb END
  );
END $$;

CREATE OR REPLACE FUNCTION public.mobile_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((public.mobile_features() ->> 'enabled')::boolean, false);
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
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'mobile.features';
  PERFORM public.log_audit_write('mobile_features_update', 'setting', 'mobile.features', before, clean, btrim(p_reason));
  RETURN public.mobile_features_state();
END $$;

-- Ownership: the doors belong to the definer role (0166 pattern, as 2120). No table grants: there are no new tables.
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

-- App Marketplace registration: the Connect Mobile cards
-- (mobile:connect-mobile-android, package types apk/aab;
-- mobile:connect-mobile-ios, package type ipa) own the mobile.features
-- setting, so a release settings snapshot may carry it for rollback.
CREATE OR REPLACE FUNCTION public.marketplace_snapshot_key_allowed(p_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT p_key IN ('weather.config', 'documents.ocr_enabled', 'mobile.features')
$$;
