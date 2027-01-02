-- 202701021358_calls_embedded_livekit (#4267): embedded LiveKit mode
-- Mirror: db/sql/202701021358_calls_embedded_livekit.sql (kept byte-identical).
-- Renumbered from 99963 on 2026-12-24: 99963 is automation_tower_read_door
-- (#4395) on main; 99953 verified free on main 77cf8936 and in the
-- reservations registry. for Connect calls (8064 completion). The deployment ships a LiveKit server and a
-- coturn TURN relay (infra/docker/docker-compose.yml) whose keys the installer generates; with mode 'embedded'
-- (the default) an admin only enables calls in Settings and no URL/key/secret is typed. Mode 'cloud' keeps the
-- 8064 behaviour: URL, API key and the sealed secret entered on the settings screen (LiveKit Cloud or any
-- external LiveKit). The config row also records the last connection test (health): when, ok or not, and a
-- short detail that never carries the secret. Deleting the configuration returns to embedded defaults.

ALTER TABLE public.connect_calls_config
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'embedded' CHECK (mode IN ('embedded', 'cloud')),
  ADD COLUMN IF NOT EXISTS last_test_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_ok boolean,
  ADD COLUMN IF NOT EXISTS last_test_detail text CHECK (last_test_detail IS NULL OR char_length(last_test_detail) <= 500);

-- Existing installs that already typed a server keep working unchanged: a stored URL/key/secret means cloud.
UPDATE public.connect_calls_config
SET mode = 'cloud'
WHERE id = 1 AND (url <> '' OR api_key <> '' OR secret_enc IS NOT NULL);

CREATE OR REPLACE FUNCTION public.calls_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings reads the call server configuration.'));
  END IF;
  SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
  RETURN jsonb_build_object(
    'mode', c.mode,
    'url', c.url, 'api_key', c.api_key, 'has_secret', c.secret_enc IS NOT NULL,
    'configured', c.mode = 'embedded' OR (c.url <> '' AND c.api_key <> '' AND c.secret_enc IS NOT NULL),
    'health', jsonb_build_object(
      'status', CASE WHEN c.last_test_at IS NULL THEN 'unknown' WHEN c.last_test_ok THEN 'healthy' ELSE 'failing' END,
      'last_test_at', c.last_test_at, 'last_test_ok', c.last_test_ok, 'detail', c.last_test_detail),
    'version', c.version, 'updated_at', c.updated_at,
    'updated_by', coalesce(public.wfe_user_ref(c.updated_by), 'null'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.calls_mode_save(p_mode text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the call server configuration.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_mode NOT IN ('embedded', 'cloud') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'mode is embedded or cloud.'));
  END IF;
  SELECT * INTO cur FROM public.connect_calls_config WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The call server configuration changed since it was read.'));
  END IF;
  UPDATE public.connect_calls_config
  SET mode = p_mode, version = cur.version + 1, updated_by = public.app_actor(), updated_at = now(),
      -- A mode change is a different server: the recorded test is no longer
      -- proof for it, so health returns to unknown until a fresh test passes.
      last_test_at = CASE WHEN p_mode IS DISTINCT FROM cur.mode THEN NULL ELSE last_test_at END,
      last_test_ok = CASE WHEN p_mode IS DISTINCT FROM cur.mode THEN NULL ELSE last_test_ok END,
      last_test_detail = CASE WHEN p_mode IS DISTINCT FROM cur.mode THEN NULL ELSE last_test_detail END
  WHERE id = 1;
  PERFORM public.log_audit_write('calls_config_mode_update', 'setting', 'calls.config',
    jsonb_build_object('mode', cur.mode), jsonb_build_object('mode', p_mode), btrim(p_reason));
  RETURN public.calls_config_json();
END $$;

-- Records one connection-test outcome (health) and audits it. The detail is written by the API from the
-- LiveKit answer (status/latency), never from the secret.
CREATE OR REPLACE FUNCTION public.admin_record_calls_test(p_ok boolean, p_detail text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings tests the call server connection.'));
  END IF;
  UPDATE public.connect_calls_config
  SET last_test_at = now(), last_test_ok = coalesce(p_ok, false),
      last_test_detail = left(coalesce(p_detail, ''), 500)
  WHERE id = 1;
  PERFORM public.log_audit_write('calls_config_test', 'setting', 'calls.config', NULL,
    jsonb_build_object('ok', coalesce(p_ok, false), 'detail', left(coalesce(p_detail, ''), 500)), NULL);
  RETURN public.calls_config_json();
END $$;

-- Delete the typed configuration: back to the embedded server with installer-generated keys.
CREATE OR REPLACE FUNCTION public.admin_clear_calls_config(p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings deletes the call server configuration.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  SELECT * INTO cur FROM public.connect_calls_config WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The call server configuration changed since it was read.'));
  END IF;
  UPDATE public.connect_calls_config
  SET mode = 'embedded', url = '', api_key = '', secret_enc = NULL,
      last_test_at = NULL, last_test_ok = NULL, last_test_detail = NULL,
      version = cur.version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE id = 1;
  PERFORM public.log_audit_write('calls_config_delete', 'setting', 'calls.config',
    jsonb_build_object('mode', cur.mode, 'url', cur.url, 'api_key', cur.api_key, 'has_secret', cur.secret_enc IS NOT NULL),
    jsonb_build_object('mode', 'embedded'), btrim(p_reason));
  RETURN public.calls_config_json();
END $$;

CREATE OR REPLACE FUNCTION public.calls_config_for_token() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calls_token' THEN
      RAISE EXCEPTION 'permission denied: the call secret is read only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false) THEN
      PERFORM public.wf_err('action_forbidden');
    END IF;
  END IF;
  SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
  RETURN jsonb_build_object('mode', c.mode, 'url', c.url, 'api_key', c.api_key, 'secret_enc', c.secret_enc);
END $$;

-- Embedded mode needs no typed configuration to start a call: the API holds the installer-generated keys.
-- The body is the 8064 call_start with only the configuration gate widened.
CREATE OR REPLACE FUNCTION public.call_start(p_kind text, p_ref uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f jsonb; live uuid; nid uuid; cfg public.connect_calls_config%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  f := public.calls_features();
  IF NOT coalesce((f ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Calls are off.'));
  END IF;
  IF p_kind NOT IN ('direct', 'channel', 'meeting') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'kind is direct, channel or meeting.'));
  END IF;
  IF NOT coalesce((f ->> CASE p_kind WHEN 'direct' THEN 'direct' WHEN 'channel' THEN 'channels' ELSE 'meetings' END)::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Calls are off for this conversation kind.'));
  END IF;
  IF NOT public.call_is_visible(p_kind, p_ref) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such conversation.'));
  END IF;
  SELECT * INTO cfg FROM public.connect_calls_config WHERE id = 1;
  IF cfg.mode <> 'embedded' AND (cfg.url = '' OR cfg.api_key = '' OR cfg.secret_enc IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The call server is not configured yet (Settings > Connect > Calls).'));
  END IF;
  SELECT c.id INTO live FROM public.connect_calls c WHERE c.kind = p_kind AND c.ref_id = p_ref AND c.ended_at IS NULL;
  IF live IS NOT NULL THEN RETURN live; END IF;
  INSERT INTO public.connect_calls (kind, ref_id, room, started_by)
  VALUES (p_kind, p_ref, 'call_' || replace(gen_random_uuid()::text, '-', ''), public.app_actor())
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('call_start', 'connect_call', nid::text, NULL,
    jsonb_build_object('kind', p_kind, 'ref_id', p_ref), NULL);
  RETURN nid;
END $$;

-- The 8064 config save, redefined now that the health columns exist: changing
-- the URL, API key or secret (or clearing it) resets the recorded test, so a
-- healthy row is only ever proof for the exact server that was tested and the
-- activation gate in the API can trust it. An unchanged save keeps the proof.
CREATE OR REPLACE FUNCTION public.calls_config_save(p_url text, p_api_key text, p_secret_enc text, p_clear_secret boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.connect_calls_config%ROWTYPE; before jsonb; changed boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the call server configuration.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  SELECT * INTO cur FROM public.connect_calls_config WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The call server configuration changed since it was read.'));
  END IF;
  before := jsonb_build_object('url', cur.url, 'api_key', cur.api_key, 'has_secret', cur.secret_enc IS NOT NULL);
  changed := coalesce(p_url, cur.url) IS DISTINCT FROM cur.url
    OR coalesce(p_api_key, cur.api_key) IS DISTINCT FROM cur.api_key
    OR (p_clear_secret AND cur.secret_enc IS NOT NULL)
    OR (p_secret_enc IS NOT NULL AND p_secret_enc IS DISTINCT FROM cur.secret_enc);
  UPDATE public.connect_calls_config SET
    url = coalesce(p_url, cur.url),
    api_key = coalesce(p_api_key, cur.api_key),
    secret_enc = CASE WHEN p_clear_secret THEN NULL WHEN p_secret_enc IS NOT NULL THEN p_secret_enc ELSE cur.secret_enc END,
    last_test_at = CASE WHEN changed THEN NULL ELSE last_test_at END,
    last_test_ok = CASE WHEN changed THEN NULL ELSE last_test_ok END,
    last_test_detail = CASE WHEN changed THEN NULL ELSE last_test_detail END,
    version = cur.version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE id = 1 RETURNING * INTO cur;
  PERFORM public.log_audit_write('calls_config_update', 'setting', 'calls.config', before,
    jsonb_build_object('url', cur.url, 'api_key', cur.api_key, 'has_secret', cur.secret_enc IS NOT NULL), btrim(p_reason));
  RETURN public.calls_config_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calls_config_json()', 'calls_mode_save(text,text,integer)',
    'admin_record_calls_test(boolean,text)', 'admin_clear_calls_config(text,integer)',
    'calls_config_for_token()', 'call_start(text,uuid)',
    'calls_config_save(text,text,text,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END LOOP;
END $$;
