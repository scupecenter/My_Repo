-- 8064: calls in Connect (contract 0.15.8064). Voice, video and group calls inside Connect - from a 1:1 thread, a channel or a
-- meeting - over the LiveKit service, behind the switch calls.features (off by default). The token for a room is minted by the API
-- (HMAC-signed in the service, never in the database); the database keeps the call ledger and the server configuration.
-- The configuration secret is stored encrypted by the API (AES-256-GCM envelope, as the integrations of 4296) and is never returned.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The guarded setting (the 8059 shape: safe reader, state, admin writer with reason + If-Match + audit)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('calls.features', '{"enabled": false}'::jsonb,
        'Calls (8064): voice, video and group calls in Connect and their options. Changed only through admin_set_calls_features.', now())
ON CONFLICT (key) DO NOTHING;

-- The central settings registry (9639) declares this key where it already exists (an existing database
-- applying 8064 after the registry); on a fresh database 8064 runs before 9639 and the guarded insert
-- is skipped, so the key is declared by the registry carrier's own list there.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('calls.features', 'connect', 'object', '{"enabled": false}'::jsonb, 'admin_set_calls_features', '/settings/connect/calls', 'Voice, video and group calls in Connect over LiveKit (migration 8064). Off by default.',
       'calls in Connect (8064): key seeded by this carrier, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"connect/calls","label_en":"Calls","label_ar":"المكالمات","order":113}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/calls","en":"Calls settings screen","ar":"شاشة إعدادات المكالمات"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.calls_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'calls.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'video', coalesce((v ->> 'video')::boolean, true),
    'direct', coalesce((v ->> 'direct')::boolean, true),
    'channels', coalesce((v ->> 'channels')::boolean, true),
    'meetings', coalesce((v ->> 'meetings')::boolean, true)
  );
END $$;

CREATE OR REPLACE FUNCTION public.calls_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((public.calls_features() ->> 'enabled')::boolean, false);
END $$;

CREATE OR REPLACE FUNCTION public.calls_features_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'calls.features';
  RETURN public.calls_features() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('calls.features'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_calls_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; clean jsonb; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the call settings.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('calls.features') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The call settings changed since they were read.'));
  END IF;
  cur := public.calls_features();
  before := cur;
  -- merge the sent keys into the shape in force (the PUT merges, it does not replace)
  clean := cur;
  IF p_value ? 'enabled' THEN clean := jsonb_set(clean, '{enabled}', to_jsonb(coalesce((p_value ->> 'enabled')::boolean, false))); END IF;
  IF p_value ? 'video' THEN clean := jsonb_set(clean, '{video}', to_jsonb(coalesce((p_value ->> 'video')::boolean, true))); END IF;
  IF p_value ? 'direct' THEN clean := jsonb_set(clean, '{direct}', to_jsonb(coalesce((p_value ->> 'direct')::boolean, true))); END IF;
  IF p_value ? 'channels' THEN clean := jsonb_set(clean, '{channels}', to_jsonb(coalesce((p_value ->> 'channels')::boolean, true))); END IF;
  IF p_value ? 'meetings' THEN clean := jsonb_set(clean, '{meetings}', to_jsonb(coalesce((p_value ->> 'meetings')::boolean, true))); END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calls.features';
  PERFORM public.log_audit_write('calls_features_update', 'setting', 'calls.features', before, clean, btrim(p_reason));
  RETURN public.calls_features_state();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tables: the call ledger and the single-row server configuration
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.connect_calls (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('direct', 'channel', 'meeting')),
  ref_id      uuid NOT NULL,
  room        text NOT NULL UNIQUE CHECK (char_length(room) BETWEEN 8 AND 128),
  started_by  uuid NOT NULL REFERENCES public.users (id),
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  ended_by    uuid REFERENCES public.users (id)
);
-- one live call per conversation at most
CREATE UNIQUE INDEX connect_calls_live_idx ON public.connect_calls (kind, ref_id) WHERE ended_at IS NULL;

CREATE TABLE public.connect_calls_config (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  url         text NOT NULL DEFAULT '' CHECK (char_length(url) <= 500),
  api_key     text NOT NULL DEFAULT '' CHECK (char_length(api_key) <= 200),
  secret_enc  text,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by  uuid REFERENCES public.users (id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.connect_calls_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.connect_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_calls FORCE ROW LEVEL SECURITY;
-- definer-only: every read and write goes through the call_* doors; the application role reads nothing directly (REVOKE in app_grants.sql)
CREATE POLICY rls_select ON public.connect_calls FOR SELECT USING (public.app_is_seeding());
CREATE POLICY rls_seed_write ON public.connect_calls FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

ALTER TABLE public.connect_calls_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_calls_config FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.connect_calls_config FOR SELECT USING (public.app_is_seeding());
CREATE POLICY rls_seed_write ON public.connect_calls_config FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The configuration doors (4296 precedent: the secret is never returned, only whether one is stored)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.calls_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls_config%ROWTYPE;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings reads the call server configuration.'));
  END IF;
  SELECT * INTO c FROM public.connect_calls_config WHERE id = 1;
  RETURN jsonb_build_object('url', c.url, 'api_key', c.api_key, 'has_secret', c.secret_enc IS NOT NULL,
    'version', c.version, 'updated_at', c.updated_at, 'updated_by', coalesce(public.wfe_user_ref(c.updated_by), 'null'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_calls_config(p_url text, p_api_key text, p_secret_enc text, p_clear_secret boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.connect_calls_config%ROWTYPE; before jsonb;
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
  UPDATE public.connect_calls_config SET
    url = coalesce(p_url, cur.url),
    api_key = coalesce(p_api_key, cur.api_key),
    secret_enc = CASE WHEN p_clear_secret THEN NULL WHEN p_secret_enc IS NOT NULL THEN p_secret_enc ELSE cur.secret_enc END,
    version = cur.version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE id = 1 RETURNING * INTO cur;
  PERFORM public.log_audit_write('calls_config_update', 'setting', 'calls.config', before,
    jsonb_build_object('url', cur.url, 'api_key', cur.api_key, 'has_secret', cur.secret_enc IS NOT NULL), btrim(p_reason));
  RETURN public.calls_config_json();
END $$;

-- Server-only door: the API reads the encrypted secret to mint room tokens, in a transaction of its own with the signed job
-- context calls_token (the ext_verify pattern of 4296). A signed-in admin with the edit right may read it; nobody else.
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
  RETURN jsonb_build_object('url', c.url, 'api_key', c.api_key, 'secret_enc', c.secret_enc);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The call doors
-- ---------------------------------------------------------------------------------------------------------------------

-- The caller sees the conversation the call belongs to: a participant of the thread (direct or channel) or of the meeting.
CREATE OR REPLACE FUNCTION public.call_is_visible(p_kind text, p_ref uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind IN ('direct', 'channel') THEN
    RETURN EXISTS (
      SELECT 1 FROM public.message_threads t
      JOIN public.message_participants mp ON mp.thread_id = t.id AND mp.user_id = public.app_actor() AND mp.left_at IS NULL
      WHERE t.id = p_ref AND t.kind = p_kind);
  END IF;
  IF p_kind = 'meeting' THEN
    RETURN EXISTS (
      SELECT 1 FROM public.connect_meetings m
      WHERE m.id = p_ref AND (m.created_by = public.app_actor()
        OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp WHERE mp.meeting_id = m.id AND mp.user_id = public.app_actor())));
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.call_live_for(p_kind text, p_ref uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.call_is_visible(p_kind, p_ref) THEN RETURN NULL; END IF;
  RETURN (SELECT c.id FROM public.connect_calls c WHERE c.kind = p_kind AND c.ref_id = p_ref AND c.ended_at IS NULL);
END $$;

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
  IF cfg.url = '' OR cfg.api_key = '' OR cfg.secret_enc IS NULL THEN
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

CREATE OR REPLACE FUNCTION public.call_join(p_call uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call;
  IF c.id IS NULL OR NOT public.call_is_visible(c.kind, c.ref_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such call.'));
  END IF;
  IF c.ended_at IS NOT NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The call has ended.'));
  END IF;
  PERFORM public.log_audit_write('call_join', 'connect_call', c.id::text, NULL, NULL, NULL);
  RETURN c.room;
END $$;

CREATE OR REPLACE FUNCTION public.call_end(p_call uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call FOR UPDATE;
  IF c.id IS NULL OR NOT public.call_is_visible(c.kind, c.ref_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such call.'));
  END IF;
  -- the starter ends their call; for a meeting the organizer may end it too
  IF c.started_by <> public.app_actor() AND NOT (c.kind = 'meeting' AND EXISTS (
    SELECT 1 FROM public.connect_meetings m WHERE m.id = c.ref_id AND m.created_by = public.app_actor())) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the one who started the call ends it.'));
  END IF;
  IF c.ended_at IS NULL THEN
    UPDATE public.connect_calls SET ended_at = now(), ended_by = public.app_actor() WHERE id = c.id;
    PERFORM public.log_audit_write('call_end', 'connect_call', c.id::text, NULL, NULL, NULL);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.call_state(p_call uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call;
  IF c.id IS NULL OR NOT public.call_is_visible(c.kind, c.ref_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such call.'));
  END IF;
  RETURN jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'ref_id', c.ref_id, 'live', c.ended_at IS NULL,
    'started_at', c.started_at, 'ended_at', c.ended_at,
    'started_by', coalesce(public.wfe_user_ref(c.started_by), 'null'::jsonb),
    'mine', c.started_by = public.app_actor(),
    'video', coalesce((public.calls_features() ->> 'video')::boolean, true));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Grants and ownership (0166 pattern, as 8059)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_calls TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_calls_config TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calls_features()', 'calls_open()', 'calls_features_state()', 'admin_set_calls_features(jsonb,text,integer)',
    'calls_config_json()', 'admin_set_calls_config(text,text,text,boolean,text,integer)', 'calls_config_for_token()',
    'call_is_visible(text,uuid)', 'call_live_for(text,uuid)', 'call_start(text,uuid)', 'call_join(uuid)', 'call_end(uuid)', 'call_state(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset plan (house pattern 0370): connect_calls and connect_calls_config are KEEP like their meetings siblings (8059).
-- The stored function text is patched in place, idempotent; the anchor must be found exactly once.
DO $$
DECLARE def text; anchor text := $q$'messages', 'message_threads', 'message_participants', 'connect_meetings', 'connect_meeting_participants', 'connect_meeting_decisions', 'user_presence',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('connect_calls' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: meetings anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'messages', 'message_threads', 'message_participants', 'connect_meetings', 'connect_meeting_participants', 'connect_meeting_decisions', 'user_presence', 'connect_calls', 'connect_calls_config',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.connect_calls, public.connect_calls_config TO pmis_reset_owner;
  END IF;
END $$;
