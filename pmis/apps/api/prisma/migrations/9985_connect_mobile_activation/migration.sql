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

-- Central settings registry declaration (9639) for the key seeded above, so the
-- registry completeness check stays empty; declared with its exact seed default,
-- global scope, owner door mobile_build_config_set, its Connect Mobile settings
-- screen, an editor with Arabic and English labels, audit policy and consumers.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('mobile.build', 'mobile', 'object', '{"enabled": false, "owner": "", "repo": "", "ref": "main", "server_url": "", "android_workflow": "mobile-android.yml", "ios_workflow": "mobile-ios.yml"}'::jsonb, 'mobile_build_config_set', '/settings/connect/mobile', 'Connect Mobile release build dispatch (9985): build-service repository, ref, server address and workflow names. Off by default. The write-only build token is sealed separately and never shown. Changed only through mobile_build_config_set with a reason.', 'mobile activation completion (9985): key seeded and declared in the same migration', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"connect/mobile","label_en":"Mobile release build","label_ar":"بناء إصدار الجوال","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/mobile","en":"Connect Mobile settings screen","ar":"شاشة إعدادات Connect Mobile"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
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
    'mobile_build_config_for_server()',
    'mobile_sealed_inventory_for_admin()', 'mobile_build_token_create(text,text,text)', 'mobile_my_push_devices_for_test()',
    'mobile_build_token_revoke(text)', 'mobile_build_inventory(text,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
  -- Architecture item 10: the sealed inventory itself is never granted to the app role.
  -- Only its two gated doors are: mobile_sealed_inventory_for_admin() (settings admin) and
  -- mobile_build_inventory(...) (one-time token + verified runner identity), both SECURITY
  -- DEFINER, so the inner call runs as the owner. Revoke explicitly for databases where an
  -- earlier draft of this migration already granted it.
  EXECUTE 'REVOKE ALL ON FUNCTION public.mobile_sealed_inventory() FROM PUBLIC, pmis_app';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mobile_sealed_inventory() TO pmis_definer';
  EXECUTE 'ALTER TABLE public.connect_mobile_build_tokens OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON public.connect_mobile_build_tokens FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.connect_mobile_build_tokens FROM sham_app, pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.connect_mobile_build_tokens TO pmis_reset_owner';
  END IF;
END $$;

-- Prev51 closure (9985 completion): (a) the Android signing key can be deleted from the
-- settings screen like every other sealed item — the sealed store and its metadata mirror
-- are removed together, audited, so a later test/build fails closed with no key; (b) a
-- finished build registers itself in the system's own App Marketplace: the runner uploads
-- the built file to the system (object storage, scanned/encrypted like every stored file)
-- and this door records the marketplace release with its SHA-256 fingerprint. No CI secret
-- or variable is a fallback for any sealed item, and no manual hosting or release record
-- is needed after a build. A signed build is scan-passed and enabled (the previous enabled
-- release of the card is disabled); an unsigned/debug test build is recorded scan-pending
-- and never enabled by itself.

CREATE OR REPLACE FUNCTION public.mobile_signing_key_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.connect_mobile_signing_secret%ROWTYPE; cur jsonb; after jsonb;
BEGIN
  PERFORM public.mobile_require_settings_admin();
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  SELECT * INTO r FROM public.connect_mobile_signing_secret WHERE id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'No Android signing key is entered yet. There is nothing to delete.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/signingKey', 'code', 'invalid',
        'message', 'No Android signing key is entered yet.'))));
  END IF;
  DELETE FROM public.connect_mobile_signing_secret WHERE id;
  -- Clear the public metadata mirror with the sealed store, so the screen, the test door
  -- and the build inventory all agree the key is gone.
  SELECT s.value INTO cur FROM public.settings s WHERE s.key = 'mobile.features' FOR UPDATE;
  IF jsonb_typeof(cur) <> 'object' THEN cur := '{}'::jsonb; END IF;
  after := cur;
  after := jsonb_set(after, '{settings}', coalesce(after -> 'settings', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release}', coalesce(after -> 'settings' -> 'release', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release,android}', coalesce(after -> 'settings' -> 'release' -> 'android', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration}',
    coalesce(after -> 'settings' -> 'release' -> 'android' -> 'keyGeneration', '{}'::jsonb), true);
  after := jsonb_set(after, '{settings,release,android,signingCertSha256}', '""'::jsonb, true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,lastFingerprint}', '""'::jsonb, true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,lastSerial}', '""'::jsonb, true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,source}', '""'::jsonb, true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,persisted}', 'false'::jsonb, true);
  after := jsonb_set(after, '{settings,release,android,keyGeneration,persistedAt}', '""'::jsonb, true);
  UPDATE public.settings SET value = after, updated_by = public.app_actor(), updated_at = clock_timestamp()
    WHERE key = 'mobile.features';
  PERFORM public.log_audit_write('connect_mobile_signing_key_deleted', 'setting', 'mobile.features',
    jsonb_build_object('fingerprint', r.fingerprint, 'serial', r.serial, 'source', r.source),
    jsonb_build_object('persisted', false), btrim(p_reason));
  RETURN public.mobile_signing_key_state();
END $$;

CREATE TABLE IF NOT EXISTS public.connect_mobile_build_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform     text NOT NULL CHECK (platform IN ('android', 'ios')),
  release_id   uuid NOT NULL REFERENCES public.marketplace_releases (id) ON DELETE CASCADE,
  run_id       text NOT NULL UNIQUE,
  file_name    text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
  content_type text NOT NULL CHECK (char_length(content_type) BETWEEN 1 AND 120),
  size_bytes   bigint NOT NULL CHECK (size_bytes > 0),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key  text NOT NULL CHECK (char_length(storage_key) BETWEEN 1 AND 300),
  signed       boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connect_mobile_build_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_mobile_build_files FORCE ROW LEVEL SECURITY;

-- The runner registers its finished build. Proof is the runner's verified OIDC identity
-- (repository/workflow/ref matched against the entered build configuration, like the
-- inventory exchange) plus a run id that already redeemed a one-time build token for this
-- platform — so only a build this system dispatched can register, exactly once per run.
-- The API has already stored the file itself in the system object storage and computed
-- its SHA-256; this door records the marketplace release and the file row together.
CREATE OR REPLACE FUNCTION public.mobile_build_release_register(
  p_platform text, p_repository text, p_workflow_ref text, p_ref text, p_run_id text,
  p_version text, p_file_name text, p_content_type text, p_size_bytes bigint,
  p_sha256 text, p_storage_key text, p_signed boolean, p_server_url text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; v_workflow text; v_ref text; v_card text; v_release uuid; v_enabled boolean;
BEGIN
  -- grant-gate: the verified runner OIDC identity plus the dispatched run id are the
  -- caller proof; any mismatch answers the same refusal and reveals nothing.
  SELECT s.value INTO cfg FROM public.settings s WHERE s.key = 'mobile.build';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE OR p_platform NOT IN ('android', 'ios') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build registration is not valid.'));
  END IF;
  v_workflow := CASE WHEN p_platform = 'android'
    THEN coalesce(nullif(cfg ->> 'android_workflow', ''), 'mobile-android.yml')
    ELSE coalesce(nullif(cfg ->> 'ios_workflow', ''), 'mobile-ios.yml') END;
  v_ref := coalesce(nullif(cfg ->> 'ref', ''), 'main');
  IF p_repository <> coalesce(cfg ->> 'owner', '') || '/' || coalesce(cfg ->> 'repo', '')
     OR p_ref NOT IN ('refs/heads/' || v_ref, 'refs/tags/' || v_ref)
     OR p_workflow_ref <> p_repository || '/.github/workflows/' || v_workflow || '@' || p_ref
     OR coalesce(p_run_id, '') = ''
     OR NOT EXISTS (SELECT 1 FROM public.connect_mobile_build_tokens
                     WHERE run_id = p_run_id AND platform = p_platform AND used_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.connect_mobile_build_files WHERE run_id = p_run_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The build registration is not valid.'));
  END IF;
  v_card := 'mobile:connect-mobile-' || p_platform;
  v_enabled := coalesce(p_signed, false);
  INSERT INTO public.marketplace_releases (card_key, version, fingerprint, changelog_en, changelog_ar,
      scan_status, scan_result, scanned_at, enabled, released_by)
  VALUES (v_card, left(p_version, 40), p_sha256,
      rtrim(coalesce(nullif(cfg ->> 'server_url', ''), p_server_url, ''), '/') || '/api/v1/connect-mobile/app-releases/' || p_platform || '/download'
        || E'\nBuilt and registered automatically by the system release build (run ' || p_run_id || ').'
        || CASE WHEN v_enabled THEN ' Signed with the sealed signing material; fingerprint verified in the build.'
                ELSE ' Unsigned test build; not enabled.' END,
      rtrim(coalesce(nullif(cfg ->> 'server_url', ''), p_server_url, ''), '/') || '/api/v1/connect-mobile/app-releases/' || p_platform || '/download'
        || E'\nبُني وسُجّل تلقائيًا من بناء الإصدار في النظام (تشغيل ' || p_run_id || ').'
        || CASE WHEN v_enabled THEN ' موقّع بمادة التوقيع المختومة وتم التحقق من البصمة في البناء.'
                ELSE ' بناء اختبار غير موقّع؛ غير مفعّل.' END,
      CASE WHEN v_enabled THEN 'scan_pass' ELSE 'scan_pending' END,
      CASE WHEN v_enabled
        THEN 'Signed build from the sealed inventory; signing fingerprint verified in the workflow; file SHA-256 recorded at registration and the stored file passed the system upload scan.'
        ELSE 'Unsigned test build; recorded only, never enabled automatically.' END,
      CASE WHEN v_enabled THEN now() ELSE NULL END,
      v_enabled, NULL)
  ON CONFLICT (card_key, version) DO UPDATE SET
      fingerprint = EXCLUDED.fingerprint, changelog_en = EXCLUDED.changelog_en,
      changelog_ar = EXCLUDED.changelog_ar, scan_status = EXCLUDED.scan_status,
      scan_result = EXCLUDED.scan_result, scanned_at = EXCLUDED.scanned_at,
      enabled = EXCLUDED.enabled, released_at = now(), row_version = public.marketplace_releases.row_version + 1
  RETURNING id INTO v_release;
  IF v_enabled THEN
    UPDATE public.marketplace_releases SET enabled = false, row_version = row_version + 1
     WHERE card_key = v_card AND id <> v_release AND enabled;
  END IF;
  INSERT INTO public.connect_mobile_build_files
    (platform, release_id, run_id, file_name, content_type, size_bytes, sha256, storage_key, signed)
  VALUES (p_platform, v_release, p_run_id, p_file_name, p_content_type, p_size_bytes,
          p_sha256, p_storage_key, v_enabled);
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
  VALUES ('connect_mobile_build_release_registered', 'marketplace_release', v_release::text,
          '{}'::jsonb,
          jsonb_build_object('platform', p_platform, 'card_key', v_card, 'version', left(p_version, 40),
            'sha256', p_sha256, 'size_bytes', p_size_bytes, 'signed', v_enabled, 'enabled', v_enabled,
            'run_id', p_run_id),
          'Finished build registered automatically in the system App Marketplace.', NULL);
  RETURN jsonb_build_object('registered', true, 'platform', p_platform, 'card_key', v_card,
    'version', left(p_version, 40), 'sha256', p_sha256, 'signed', v_enabled, 'enabled', v_enabled);
END $$;

-- The stored build file behind the enabled, scan-passed marketplace release of one
-- platform, for the signed-in download door. Same gates as mobile_app_releases.
CREATE OR REPLACE FUNCTION public.mobile_build_file_for_download(p_platform text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_admin boolean; v_open boolean; v_direct boolean; r record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  v_admin := coalesce(public.app_actor_is_admin('admin.settings', 'view'), false);
  v_open := public.mobile_open();
  v_direct := coalesce((public.mobile_features() -> 'settings' -> 'distribution' ->> 'directDownloadEnabled')::boolean, false);
  IF NOT (v_open OR v_admin) OR p_platform NOT IN ('android', 'ios')
     OR (p_platform = 'android' AND NOT v_admin AND NOT v_direct) THEN
    RETURN jsonb_build_object('found', false);
  END IF;
  SELECT f.file_name, f.content_type, f.size_bytes, f.sha256, f.storage_key, rel.version
    INTO r
    FROM public.marketplace_releases rel
    JOIN public.connect_mobile_build_files f ON f.release_id = rel.id
   WHERE rel.enabled AND rel.scan_status = 'scan_pass'
     AND rel.card_key = 'mobile:connect-mobile-' || p_platform
   ORDER BY rel.released_at DESC, f.created_at DESC
   LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;
  RETURN jsonb_build_object('found', true, 'file_name', r.file_name, 'content_type', r.content_type,
    'size_bytes', r.size_bytes, 'sha256', r.sha256, 'storage_key', r.storage_key, 'version', r.version);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mobile_signing_key_delete(text)',
    'mobile_build_release_register(text,text,text,text,text,text,text,text,bigint,text,text,boolean,text)',
    'mobile_build_file_for_download(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
  EXECUTE 'ALTER TABLE public.connect_mobile_build_files OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON public.connect_mobile_build_files FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.connect_mobile_build_files FROM sham_app, pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.connect_mobile_build_files TO pmis_reset_owner';
  END IF;
END $$;

-- Data reset coverage: registered build files are release records and one-time build
-- tokens are hash-only access evidence, both KEEP like marketplace_releases.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_mobile_build_files' IN def) = 0 THEN
    IF position($q$'marketplace_releases',$q$ IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no marketplace_releases row to patch'; END IF;
    def := replace(def, $q$'marketplace_releases',$q$, $q$'marketplace_releases', 'connect_mobile_build_files', 'connect_mobile_build_tokens',$q$);
    EXECUTE def;
  ELSIF position('connect_mobile_build_tokens' IN def) = 0 THEN
    def := replace(def, $q$'connect_mobile_build_files',$q$, $q$'connect_mobile_build_files', 'connect_mobile_build_tokens',$q$);
    EXECUTE def;
  END IF;
END $$;

-- Registry declaration for notifications.retention (seeded by 12644 before the 9639 registry in
-- lexicographic order), so the registry completeness check stays empty.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('notifications.retention', 'notifications', 'object', '{"enabled":true,"archive_after_days":90,"purge_after_days":365,"never_purge_unread":true,"legal_hold_kinds":[],"mobile_channel":"push","single_unit":true}'::jsonb, 'notifications_retention_tick', '/settings/alerts/policy', 'Unified notifications/mobile archive and purge policy (12644): read notifications archive, archived purge, unread never auto-deleted, legal-hold kinds exempt, every purge audited.', 'mobile activation completion (9985): declaration for the 12644 seed', now(), ARRAY['global'], '{"required_keys":["enabled","archive_after_days","purge_after_days"]}'::jsonb, '{"control":"json","section":"alerts/policy","label_en":"Notifications retention","label_ar":"الاحتفاظ بالإشعارات","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/policy","en":"Notifications policy screen","ar":"شاشة سياسة الإشعارات"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
