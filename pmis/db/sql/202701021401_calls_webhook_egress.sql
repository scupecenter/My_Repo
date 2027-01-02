-- 202701021401_calls_webhook_egress (#4267, package 35 completion): the native
-- LiveKit surfaces that were missing -- screen share, the signed webhook
-- receiver and Egress recording -- behind calls.features switches that are
-- OFF by default (screen_share, recording). Mirror:
-- db/sql/202701021401_calls_webhook_egress.sql (kept byte-identical). Sorts after
-- 999569 and before 99957, the 9997 RLS sweep and the 9998 definer patch.
-- The webhook is verified in the API (HS256 JWT signed with the sealed
-- server secret, sha256 body claim, expiry) and recorded here through the
-- signed job context calls_webhook alone: every event is deduped by its
-- LiveKit event id, room_finished ends the ledger call, egress_ended closes
-- the recording row, and lifecycle facts travel the one
-- automation_event_outbox (IDs only, never a token/room/secret). Egress is
-- started/stopped by the call starter (or meeting organizer) only, through
-- the pinned-https server API in the service; the recording output is the
-- LiveKit Egress service's own configured destination (external
-- prerequisite, like the TURN server of package 42) -- no env value, no
-- installer key and no second queue is introduced.

-- 1. Feature switches: screen_share and recording join calls.features,
-- both OFF until an admin turns them on in Settings > Connect > Calls.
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
    'meetings', coalesce((v ->> 'meetings')::boolean, true),
    'screen_share', coalesce((v ->> 'screen_share')::boolean, false),
    'recording', coalesce((v ->> 'recording')::boolean, false)
  );
END $$;

-- call_state carries the two switches so Web/Mobile render the controls
-- only when the admin enabled them.
CREATE OR REPLACE FUNCTION public.call_state(p_call uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE; f jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call;
  IF c.id IS NULL OR NOT public.call_is_visible(c.kind, c.ref_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such call.'));
  END IF;
  f := public.calls_features();
  RETURN jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'ref_id', c.ref_id, 'live', c.ended_at IS NULL,
    'started_at', c.started_at, 'ended_at', c.ended_at,
    'started_by', coalesce(public.wfe_user_ref(c.started_by), 'null'::jsonb),
    'mine', c.started_by = public.app_actor(),
    'video', coalesce((f ->> 'video')::boolean, true),
    'screen_share', coalesce((f ->> 'screen_share')::boolean, false),
    'recording', coalesce((f ->> 'recording')::boolean, false),
    'egress_active', EXISTS (SELECT 1 FROM public.connect_call_egress e
                              WHERE e.call_id = c.id AND e.status IN ('starting', 'active')));
END $$;

-- 2. The webhook ledger (dedupe) and the egress ledger. Definer-only,
-- FORCE RLS, real FKs to the call ledger and users.
CREATE TABLE IF NOT EXISTS public.connect_call_webhook_events (
  event_id    text PRIMARY KEY CHECK (char_length(event_id) BETWEEN 1 AND 200),
  event       text NOT NULL CHECK (char_length(event) BETWEEN 1 AND 64),
  call_id     uuid REFERENCES public.connect_calls (id),
  identity    text CHECK (identity IS NULL OR char_length(identity) <= 200),
  received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connect_call_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_call_webhook_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.connect_call_webhook_events;
CREATE POLICY rls_select ON public.connect_call_webhook_events FOR SELECT TO sham_app, sham_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, sham_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON public.connect_call_webhook_events;
CREATE POLICY rls_seed_write ON public.connect_call_webhook_events FOR ALL TO sham_app, sham_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, sham_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE TABLE IF NOT EXISTS public.connect_call_egress (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id     uuid NOT NULL REFERENCES public.connect_calls (id),
  egress_id   text UNIQUE CHECK (egress_id IS NULL OR char_length(egress_id) BETWEEN 1 AND 200),
  status      text NOT NULL DEFAULT 'starting' CHECK (status IN ('starting', 'active', 'ended', 'failed')),
  started_by  uuid NOT NULL REFERENCES public.users (id),
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  error       text CHECK (error IS NULL OR char_length(error) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS connect_call_egress_live_idx
  ON public.connect_call_egress (call_id) WHERE status IN ('starting', 'active');
ALTER TABLE public.connect_call_egress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_call_egress FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.connect_call_egress;
CREATE POLICY rls_select ON public.connect_call_egress FOR SELECT TO sham_app, sham_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, sham_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON public.connect_call_egress;
CREATE POLICY rls_seed_write ON public.connect_call_egress FOR ALL TO sham_app, sham_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, sham_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- 3. The webhook door: signed job context only (the API verified the
-- LiveKit signature before calling). Dedupe by event id; a replay is a
-- no-op. room_finished ends the ledger call exactly once; egress_ended
-- closes the recording row. Unknown rooms are recorded with no call link
-- and never create state.
CREATE OR REPLACE FUNCTION public.calls_webhook_record(
  p_event_id text, p_event text, p_room text, p_identity text, p_egress_id text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE; inserted boolean;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calls_webhook' THEN
    RAISE EXCEPTION 'calls webhook door requires the signed calls_webhook job context'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_event_id IS NULL OR char_length(p_event_id) NOT BETWEEN 1 AND 200
     OR p_event IS NULL OR char_length(p_event) NOT BETWEEN 1 AND 64 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The webhook event is not allowed.'));
  END IF;
  SELECT * INTO c FROM public.connect_calls WHERE room = p_room;
  INSERT INTO public.connect_call_webhook_events (event_id, event, call_id, identity)
  VALUES (p_event_id, p_event, c.id, nullif(left(coalesce(p_identity, ''), 200), ''))
  ON CONFLICT (event_id) DO NOTHING
  RETURNING true INTO inserted;
  IF inserted IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('recorded', false, 'duplicate', true, 'call_id', c.id);
  END IF;
  IF p_event = 'room_finished' AND c.id IS NOT NULL AND c.ended_at IS NULL THEN
    UPDATE public.connect_calls SET ended_at = now() WHERE id = c.id;
    UPDATE public.connect_call_egress SET status = 'ended', ended_at = now()
      WHERE call_id = c.id AND status IN ('starting', 'active');
    PERFORM public.calls_emit('call_ended',
      jsonb_build_object('call_id', c.id, 'kind', c.kind, 'ref_id', c.ref_id, 'source', 'livekit_webhook'),
      'call-ended:' || c.id::text);
  ELSIF p_event = 'egress_ended' AND p_egress_id IS NOT NULL THEN
    UPDATE public.connect_call_egress SET status = 'ended', ended_at = now()
      WHERE egress_id = p_egress_id AND status IN ('starting', 'active');
    IF c.id IS NOT NULL THEN
      PERFORM public.calls_emit('call_recording_ended',
        jsonb_build_object('call_id', c.id, 'source', 'livekit_webhook'),
        'call-recording-ended:' || p_egress_id);
    END IF;
  ELSIF c.id IS NOT NULL AND p_event IN ('room_started', 'participant_joined', 'participant_left') THEN
    PERFORM public.calls_emit('call_' || p_event,
      jsonb_build_object('call_id', c.id, 'source', 'livekit_webhook'),
      'call-webhook:' || p_event_id);
  END IF;
  RETURN jsonb_build_object('recorded', true, 'duplicate', false, 'call_id', c.id);
END $$;

-- 4. Egress doors: only the starter (or meeting organizer), only while
-- recording is on, one live recording per call (idempotent start).
CREATE OR REPLACE FUNCTION public.call_egress_authorize(p_call uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.connect_calls%ROWTYPE; e public.connect_call_egress%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.connect_calls WHERE id = p_call FOR UPDATE;
  IF c.id IS NULL OR NOT public.call_is_visible(c.kind, c.ref_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such call.'));
  END IF;
  IF c.started_by <> public.app_actor() AND NOT (c.kind = 'meeting' AND EXISTS (
    SELECT 1 FROM public.connect_meetings m WHERE m.id = c.ref_id AND m.created_by = public.app_actor())) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the one who started the call records it.'));
  END IF;
  IF c.ended_at IS NOT NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The call has ended.'));
  END IF;
  IF NOT coalesce((public.calls_features() ->> 'recording')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Call recording is off (Settings > Connect > Calls).'));
  END IF;
  SELECT * INTO e FROM public.connect_call_egress
    WHERE call_id = c.id AND status IN ('starting', 'active');
  RETURN jsonb_build_object('call_id', c.id, 'room', c.room,
    'egress_id', e.egress_id, 'status', e.status);
END $$;

CREATE OR REPLACE FUNCTION public.call_egress_record(
  p_call uuid, p_egress_id text, p_status text, p_error text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE auth jsonb; e public.connect_call_egress%ROWTYPE;
BEGIN
  auth := public.call_egress_authorize(p_call);
  IF p_status NOT IN ('active', 'ended', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The recording status is not allowed.'));
  END IF;
  SELECT * INTO e FROM public.connect_call_egress
    WHERE call_id = p_call AND status IN ('starting', 'active') FOR UPDATE;
  IF e.id IS NULL THEN
    INSERT INTO public.connect_call_egress (call_id, egress_id, status, started_by, ended_at, error)
    VALUES (p_call, nullif(p_egress_id, ''), p_status, public.app_actor(),
            CASE WHEN p_status IN ('ended', 'failed') THEN now() END,
            nullif(left(coalesce(p_error, ''), 500), ''))
    RETURNING * INTO e;
  ELSE
    UPDATE public.connect_call_egress
    SET egress_id = coalesce(nullif(p_egress_id, ''), egress_id),
        status = p_status,
        ended_at = CASE WHEN p_status IN ('ended', 'failed') THEN now() ELSE ended_at END,
        error = nullif(left(coalesce(p_error, ''), 500), '')
    WHERE id = e.id RETURNING * INTO e;
  END IF;
  IF p_status = 'active' THEN
    PERFORM public.calls_emit('call_recording_started',
      jsonb_build_object('call_id', p_call, 'started_by', public.app_actor()),
      'call-recording-started:' || e.id::text);
  END IF;
  PERFORM public.log_audit_write('call_egress_' || p_status, 'connect_call', p_call::text, NULL, NULL, NULL);
  RETURN jsonb_build_object('call_id', p_call, 'egress_id', e.egress_id, 'status', e.status);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_call_webhook_events TO sham_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_call_egress TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calls_features()', 'call_state(uuid)',
    'calls_webhook_record(text,text,text,text,text)',
    'call_egress_authorize(uuid)', 'call_egress_record(uuid,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
  END LOOP;
END $$;

-- Gate repairs (same carrier): trigger functions are never PUBLIC-executable,
-- the call_incoming mail kind joins mail_kind_catalogue(), and the two call
-- egress/webhook tables are classified KEEP in data_reset_plan() (call
-- communication records, kept like connect_calls; docs/ops/data-reset.md
-- carries the same decision).
REVOKE ALL ON FUNCTION public.calls_activation_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.calls_config_change_disables() FROM PUBLIC;

DO $$
DECLARE def text; before text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''call_incoming''' IN def) = 0 THEN
    before := def;
    def := replace(def, ']) WITH ORDINALITY', ', ''call_incoming'']) WITH ORDINALITY');
    IF def = before THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    EXECUTE def;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.mail_kind_catalogue()) c
                  WHERE c ->> 'kind' = 'call_incoming') THEN
    RAISE EXCEPTION 'mail_kind_catalogue: call_incoming is still missing after the patch';
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''connect_call_egress''' IN def) = 0 THEN
    IF position('''connect_calls_config''' IN def) > 0 THEN
      def := replace(def, '''connect_calls_config''',
        '''connect_calls_config'', ''connect_call_egress'', ''connect_call_webhook_events''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the connect_calls_config anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.connect_call_egress, public.connect_call_webhook_events TO pmis_reset_owner;
