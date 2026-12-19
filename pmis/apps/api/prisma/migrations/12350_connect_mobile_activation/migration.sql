-- Connect Mobile activation-only completion (12350): google-services.json and iOS release signing
-- are entered once from Settings > Connect > Mobile, sealed in the same secrets table as the push
-- provider keys, and their non-secret metadata mirrored into the mobile.features contract
-- (notifications.googleServices, release.ios.certificate, release.ios.provisioningProfile).
-- The admin enters data and activates; nothing is sealed outside the system by hand.
-- No door returns a stored value to a person; audit rows carry configured state and metadata only.

-- Widen the provider set and the sealed length (certificates/profiles are larger than push keys).
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.connect_mobile_push_secrets'::regclass AND contype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE public.connect_mobile_push_secrets DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE public.connect_mobile_push_secrets
  ADD CONSTRAINT connect_mobile_push_secrets_provider_check
    CHECK (provider IN ('apns', 'fcm', 'google_services', 'ios_certificate', 'ios_profile')),
  ADD CONSTRAINT connect_mobile_push_secrets_sealed_check
    CHECK (char_length(sealed) BETWEEN 20 AND 300000);

-- Which provider keys and build files are entered. Booleans and who/when only; never a value.
CREATE OR REPLACE FUNCTION public.mobile_push_keys_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_require_settings_admin();
  RETURN jsonb_build_object(
    'apns_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'apns'),
    'fcm_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'fcm'),
    'google_services_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'google_services'),
    'ios_certificate_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'ios_certificate'),
    'ios_profile_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'ios_profile'),
    'updated_at', (SELECT max(updated_at) FROM public.connect_mobile_push_secrets),
    'can_edit', true);
END $$;

-- The sender job reads only the two push provider keys, never the build files.
CREATE OR REPLACE FUNCTION public.mobile_push_secrets_for_sender() RETURNS TABLE (provider text, sealed text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connect_mobile_push' THEN
    RAISE EXCEPTION 'mobile_push_secrets_for_sender: the signed connect_mobile_push job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY SELECT s.provider, s.sealed FROM public.connect_mobile_push_secrets s
    WHERE s.provider IN ('apns', 'fcm');
END $$;

-- Enter (or clear, with p_sealed NULL) a mobile build file entered from the settings screen:
-- google-services.json, the iOS distribution certificate, or the provisioning profile.
-- The API validates and seals it before this door; the non-secret metadata is mirrored into the
-- settings contract so the screen shows configured state without any value leaving the server.
CREATE OR REPLACE FUNCTION public.mobile_build_secret_set(
  p_provider text, p_sealed text, p_metadata jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_before boolean; cur jsonb; after jsonb; v_path text[];
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_provider NOT IN ('google_services', 'ios_certificate', 'ios_profile') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/provider', 'code', 'invalid', 'message', 'provider is google_services, ios_certificate or ios_profile.'))));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_metadata IS NULL OR jsonb_typeof(p_metadata) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/metadata', 'code', 'invalid', 'message', 'metadata is an object.'))));
  END IF;
  v_before := EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = p_provider);
  IF p_sealed IS NULL THEN
    DELETE FROM public.connect_mobile_push_secrets WHERE provider = p_provider;
  ELSE
    INSERT INTO public.connect_mobile_push_secrets (provider, sealed, updated_by, updated_at)
    VALUES (p_provider, p_sealed, public.app_actor(), now())
    ON CONFLICT (provider) DO UPDATE SET sealed = EXCLUDED.sealed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  -- Mirror the non-secret metadata into the contract, creating the nested objects when absent.
  v_path := CASE p_provider
    WHEN 'google_services' THEN ARRAY['settings','notifications','googleServices']
    WHEN 'ios_certificate' THEN ARRAY['settings','release','ios','certificate']
    ELSE ARRAY['settings','release','ios','provisioningProfile'] END;
  SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'mobile.features' FOR UPDATE;
  IF jsonb_typeof(cur) <> 'object' THEN cur := '{}'::jsonb; END IF;
  after := cur;
  after := jsonb_set(after, '{settings}', coalesce(after -> 'settings', '{}'::jsonb), true);
  IF p_provider = 'google_services' THEN
    after := jsonb_set(after, '{settings,notifications}', coalesce(after -> 'settings' -> 'notifications', '{}'::jsonb), true);
  ELSE
    after := jsonb_set(after, '{settings,release}', coalesce(after -> 'settings' -> 'release', '{}'::jsonb), true);
    after := jsonb_set(after, '{settings,release,ios}', coalesce(after -> 'settings' -> 'release' -> 'ios', '{}'::jsonb), true);
  END IF;
  after := jsonb_set(after, v_path, p_metadata, true);
  UPDATE public.settings SET value = after, updated_by = public.app_actor(), updated_at = clock_timestamp()
    WHERE key = 'mobile.features';
  PERFORM public.log_audit_write('connect_mobile_build_secret_update', 'setting', 'mobile.build.' || p_provider,
    jsonb_build_object('configured', v_before),
    jsonb_build_object('configured', p_sealed IS NOT NULL, 'metadata', p_metadata), btrim(p_reason));
  RETURN public.mobile_push_keys_state();
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.mobile_build_secret_set(text,text,jsonb,text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.mobile_build_secret_set(text,text,jsonb,text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mobile_build_secret_set(text,text,jsonb,text) TO pmis_definer';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mobile_build_secret_set(text,text,jsonb,text) TO pmis_app';
END $$;
