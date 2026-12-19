-- Connect Mobile activation-only completion (9985): google-services.json and iOS release signing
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
    CHECK (provider IN ('apns', 'fcm', 'google_services', 'ios_certificate', 'ios_profile', 'github_token')),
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
    'build_token_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'github_token'),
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


-- Release build from the sealed inventory (9985 completion): the admin enters the build-service
-- repository and a write-only token once in Settings > Connect > Mobile (sealed like every item
-- above, provider 'github_token'), enables it, and presses Build. The server mints a one-time
-- build token (only its SHA-256 hash is stored, 30 minutes, one platform, single use), dispatches
-- the workflow with that token, and the runner exchanges it once for the sealed inventory
-- (google-services.json, the Android signing keystore, the iOS certificate/profile) unsealed
-- inside the API process. No build secret is sealed by hand outside the system; clearing the
-- token or switching the build off stops every later build. Off by default.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('mobile.build', '{"enabled": false, "owner": "", "repo": "", "ref": "main", "server_url": "", "android_workflow": "mobile-android.yml", "ios_workflow": "mobile-ios.yml"}'::jsonb,
        'Connect Mobile release build dispatch. Off by default. Changed only through mobile_build_config_set.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.connect_mobile_build_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  run_id text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- A database that already ran an earlier 9985 keeps its table: add the column in place.
ALTER TABLE public.connect_mobile_build_tokens ADD COLUMN IF NOT EXISTS run_id text;
ALTER TABLE public.connect_mobile_build_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_mobile_build_tokens FORCE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX IF NOT EXISTS connect_mobile_build_tokens_run_id_key
  ON public.connect_mobile_build_tokens (run_id) WHERE run_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.mobile_build_config_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'mobile.build';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'owner', coalesce(v ->> 'owner', ''), 'repo', coalesce(v ->> 'repo', ''),
    'ref', coalesce(nullif(v ->> 'ref', ''), 'main'),
    'server_url', coalesce(v ->> 'server_url', ''),
    'android_workflow', coalesce(nullif(v ->> 'android_workflow', ''), 'mobile-android.yml'),
    'ios_workflow', coalesce(nullif(v ->> 'ios_workflow', ''), 'mobile-ios.yml'),
    'token_configured', EXISTS (SELECT 1 FROM public.connect_mobile_push_secrets WHERE provider = 'github_token'),
    'can_edit', true);
END $$;

-- Save the build configuration; p_sealed_token NULL clears the token, '' leaves it unchanged.
CREATE OR REPLACE FUNCTION public.mobile_build_config_set(p_config jsonb, p_sealed_token text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  before := public.mobile_build_config_state();
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('mobile.build', p_config, 'Connect Mobile release build dispatch. Off by default.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = public.app_actor(), updated_at = clock_timestamp();
  IF p_sealed_token IS NULL THEN
    DELETE FROM public.connect_mobile_push_secrets WHERE provider = 'github_token';
  ELSIF p_sealed_token <> '' THEN
    INSERT INTO public.connect_mobile_push_secrets (provider, sealed, updated_by, updated_at)
    VALUES ('github_token', p_sealed_token, public.app_actor(), now())
    ON CONFLICT (provider) DO UPDATE SET sealed = EXCLUDED.sealed, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  PERFORM public.log_audit_write('connect_mobile_build_config_update', 'setting', 'mobile.build',
    before, public.mobile_build_config_state(), btrim(p_reason));
  RETURN public.mobile_build_config_state();
END $$;

-- Server-only read for the dispatch/test doors: the configuration plus the sealed token.
CREATE OR REPLACE FUNCTION public.mobile_build_config_for_server() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_require_settings_admin();
  RETURN public.mobile_build_config_state() || jsonb_build_object(
    'sealed_token', (SELECT sealed FROM public.connect_mobile_push_secrets WHERE provider = 'github_token'));
END $$;

-- Every sealed item, for the admin test door and the one-time inventory exchange. The API
-- unseals inside its own process; no person receives a value from these doors.
CREATE OR REPLACE FUNCTION public.mobile_sealed_inventory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN jsonb_build_object(
    'secrets', coalesce((SELECT jsonb_object_agg(provider, sealed) FROM public.connect_mobile_push_secrets
                          WHERE provider <> 'github_token'), '{}'::jsonb),
    'signing_sealed', (SELECT sealed FROM public.connect_mobile_signing_secret LIMIT 1),
    'features', coalesce((SELECT value FROM public.settings WHERE key = 'mobile.features'), '{}'::jsonb),
    'build', coalesce((SELECT value FROM public.settings WHERE key = 'mobile.build'), '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.mobile_sealed_inventory_for_admin() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_require_settings_admin();
  RETURN public.mobile_sealed_inventory();
END $$;

CREATE OR REPLACE FUNCTION public.mobile_build_token_create(p_token_hash text, p_platform text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  cfg := public.mobile_build_config_state();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The release build is switched off. Turn it on in Settings > Connect > Mobile first.'));
  END IF;
  DELETE FROM public.connect_mobile_build_tokens WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.connect_mobile_build_tokens (token_hash, platform, expires_at, created_by)
  VALUES (p_token_hash, p_platform, now() + interval '30 minutes', public.app_actor());
  PERFORM public.log_audit_write('connect_mobile_build_dispatch', 'setting', 'mobile.build.' || p_platform,
    '{}'::jsonb, jsonb_build_object('platform', p_platform), btrim(p_reason));
  RETURN jsonb_build_object('platform', p_platform, 'expires_in_seconds', 1800);
END $$;

CREATE OR REPLACE FUNCTION public.mobile_build_token_revoke(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_require_settings_admin();
  UPDATE public.connect_mobile_build_tokens SET used_at = now()
   WHERE token_hash = p_token_hash AND used_at IS NULL;
  RETURN jsonb_build_object('revoked', true);
END $$;

-- The runner exchange: two proofs, never the one-time token alone (it travels as a
-- visible workflow_dispatch input). The API first verifies the runner's GitHub Actions
-- OIDC signature, issuer, audience and expiry; here the verified repository, workflow
-- and ref must match the entered build configuration and the run id must be unused,
-- all checked BEFORE the one-time token is consumed, so a stolen token cannot burn or
-- redeem the exchange. Single use is atomic; every refusal answers the same way.
-- The old two-argument door (one-time token alone) must not survive as an overload.
DROP FUNCTION IF EXISTS public.mobile_build_inventory(text, text);
CREATE OR REPLACE FUNCTION public.mobile_build_inventory(
  p_token_hash text, p_platform text, p_repository text, p_workflow_ref text,
  p_ref text, p_run_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; v_platform text; v_workflow text; v_ref text;
BEGIN
  -- grant-gate: the one-time build token hash plus the verified runner OIDC identity
  -- (repository/workflow/ref/run matched here) are the caller proof; a wrong, expired,
  -- reused or wrong-platform token, or a runner identity that does not match the entered
  -- build configuration, answers the same refusal and reveals nothing.
  SELECT s.value INTO cfg FROM public.settings s WHERE s.key = 'mobile.build';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  v_workflow := CASE WHEN p_platform = 'android'
    THEN coalesce(nullif(cfg ->> 'android_workflow', ''), 'mobile-android.yml')
    ELSE coalesce(nullif(cfg ->> 'ios_workflow', ''), 'mobile-ios.yml') END;
  v_ref := coalesce(nullif(cfg ->> 'ref', ''), 'main');
  IF p_repository <> coalesce(cfg ->> 'owner', '') || '/' || coalesce(cfg ->> 'repo', '')
     OR p_ref NOT IN ('refs/heads/' || v_ref, 'refs/tags/' || v_ref)
     OR p_workflow_ref <> p_repository || '/.github/workflows/' || v_workflow || '@' || p_ref
     OR coalesce(p_run_id, '') = ''
     OR EXISTS (SELECT 1 FROM public.connect_mobile_build_tokens WHERE run_id = p_run_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  BEGIN
    UPDATE public.connect_mobile_build_tokens
       SET used_at = now(), run_id = p_run_id
     WHERE token_hash = p_token_hash AND platform = p_platform
       AND used_at IS NULL AND expires_at > now()
    RETURNING platform INTO v_platform;
  EXCEPTION WHEN unique_violation THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END;
  IF v_platform IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build token is not valid.'));
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('connect_mobile_build_inventory', 'setting', 'mobile.build.' || p_platform,
          '{}'::jsonb, jsonb_build_object('platform', p_platform, 'run_id', p_run_id),
          'One-time build token and runner identity exchanged for the sealed inventory.', NULL);
  RETURN public.mobile_sealed_inventory() || jsonb_build_object('platform', p_platform);
END $$;

-- The admin test-send door: only the caller's own active devices, with their push tokens, to
-- the server process that sends one real test push to them. Settings-admin only; the tokens
-- never reach a screen or a response body. No other person's device is ever returned.
CREATE OR REPLACE FUNCTION public.mobile_my_push_devices_for_test() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_require_settings_admin();
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('platform', d.platform, 'push_token', d.push_token)
                     ORDER BY d.platform, d.created_at)
    FROM public.connect_mobile_devices d
    WHERE d.user_id = public.app_actor() AND d.revoked_at IS NULL), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'mobile_build_config_state()', 'mobile_build_config_set(jsonb,text,text)',
    'mobile_build_config_for_server()', 'mobile_sealed_inventory()',
    'mobile_sealed_inventory_for_admin()', 'mobile_build_token_create(text,text,text)', 'mobile_my_push_devices_for_test()',
    'mobile_build_token_revoke(text)', 'mobile_build_inventory(text,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
  EXECUTE 'ALTER TABLE public.connect_mobile_build_tokens OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON public.connect_mobile_build_tokens FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.connect_mobile_build_tokens FROM sham_app, pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.connect_mobile_build_tokens TO pmis_reset_owner';
  END IF;
END $$;
