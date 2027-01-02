-- 99986_teams_graph_complete: Microsoft Teams complete on the 9619 kind (off by default, admin-activated).
-- Mirror: db/sql/99986_teams_graph_complete.sql (kept identical to prisma/migrations/99986_teams_graph_complete/migration.sql).
--
-- WHAT THIS CHANGES. 9619 gave Teams a channel webhook (messages out, HMAC events in). This completes
-- the connector so a System Admin only enters data and activates: tenant/client/organizer/team/channel
-- ids in config, the client secret inside the same encrypted secret envelope
-- {"webhook_url?","security_token?","client_secret?"}, OAuth client-credentials to Microsoft Graph,
-- a recorded connection test, automatic Teams meeting creation for a Connect meeting (invitees from
-- its participants), update/cancel, recording + transcript + attendance sync into the meeting link
-- (transcript becomes the minutes only when the admin switch says so and no minutes exist yet),
-- channel messages through Graph when team/channel ids are set (webhook stays the fallback), and
-- decision/meeting events queued by trigger into teams_messages plus the general integration outbox.
-- Tables: teams_meeting_links (one per Connect meeting, idempotent), teams_connection_tests.
-- Both guarded, RLS definer-only, data-reset KEEP, like teams_messages (9619). Additive, safe to repeat.

CREATE TABLE IF NOT EXISTS public.teams_meeting_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id       uuid NOT NULL UNIQUE REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued', 'creating', 'created', 'failed', 'cancelled', 'synced')),
  graph_event_id   text,
  graph_meeting_id text,
  join_url         text CHECK (join_url IS NULL OR join_url ~ '^https://'),
  organizer_upn    text,
  recording_url    text,
  transcript_url   text,
  transcript_text  text CHECK (transcript_text IS NULL OR char_length(transcript_text) <= 500000),
  attendance       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attendance) = 'array'),
  error            text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  synced_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teams_meeting_links_status_idx ON public.teams_meeting_links (status, created_at);

CREATE TABLE IF NOT EXISTS public.teams_connection_tests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ok         boolean NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teams_connection_tests_created_idx ON public.teams_connection_tests (created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['teams_meeting_links', 'teams_connection_tests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END LOOP;
END $$;

-- Literal enable/force for both tables (the loop above applies them dynamically): RLS is
-- fail-closed for the owner too, and the static RLS-coverage gate reads these statements.
ALTER TABLE public.teams_meeting_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_meeting_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.teams_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_connection_tests FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.teams_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT s.config FROM public.ext_integration_settings s WHERE s.kind = 'teams'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.teams_meeting_link_json(p public.teams_meeting_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'meeting_id', p.meeting_id, 'status', p.status,
    'graph_event_id', p.graph_event_id, 'graph_meeting_id', p.graph_meeting_id, 'join_url', p.join_url,
    'organizer_upn', p.organizer_upn, 'recording_url', p.recording_url, 'transcript_url', p.transcript_url,
    'transcript_text', p.transcript_text, 'attendance', p.attendance, 'error', p.error,
    'synced_at', p.synced_at, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

-- The actor may run the Teams meeting doors for a meeting: its organizer, or a settings admin.
CREATE OR REPLACE FUNCTION public.teams_meeting_actor_ok(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_ctx_get('job_name') = 'teams_dispatch'
      OR EXISTS (SELECT 1 FROM public.connect_meetings m
                  WHERE m.id = p_meeting AND m.created_by = public.app_actor())
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
$$;

-- Begin (idempotent): one link per meeting; returns the meeting + invitee emails the Graph event needs.
CREATE OR REPLACE FUNCTION public.teams_meeting_begin(p_meeting uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.connect_meetings%ROWTYPE; link public.teams_meeting_links%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('teams');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO m FROM public.connect_meetings WHERE id = p_meeting;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.teams_meeting_actor_ok(p_meeting) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.teams_meeting_links (meeting_id, status, organizer_upn)
  VALUES (p_meeting, 'creating', NULLIF(public.teams_config() ->> 'organizer_upn', ''))
  ON CONFLICT (meeting_id) DO UPDATE SET
    status = CASE WHEN public.teams_meeting_links.status IN ('created', 'synced') THEN public.teams_meeting_links.status ELSE 'creating' END,
    organizer_upn = COALESCE(NULLIF(public.teams_config() ->> 'organizer_upn', ''), public.teams_meeting_links.organizer_upn),
    updated_at = now()
  RETURNING * INTO link;
  RETURN jsonb_build_object('link', public.teams_meeting_link_json(link),
    'meeting', jsonb_build_object('id', m.id, 'title', m.title, 'body', m.body, 'starts_at', m.starts_at,
      'ends_at', m.ends_at, 'location', m.location, 'status', m.status, 'provider', m.provider, 'join_url', m.join_url),
    'participants', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'user_id', mp.user_id, 'name', u.display_name, 'email', u.email, 'role', mp.role) ORDER BY mp.role = 'organizer' DESC, u.display_name)
      FROM public.connect_meeting_participants mp JOIN public.users u ON u.id = mp.user_id
      WHERE mp.meeting_id = p_meeting), '[]'::jsonb));
END $$;

-- Mark the Graph result; a created meeting writes its join link back onto the Connect meeting.
CREATE OR REPLACE FUNCTION public.teams_meeting_mark(p_meeting uuid, p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.teams_meeting_links%ROWTYPE; v_status text := COALESCE(p_json ->> 'status', '');
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.teams_meeting_actor_ok(p_meeting) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF v_status NOT IN ('created', 'failed', 'cancelled', 'synced') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.teams_meeting_links SET
    status = v_status,
    graph_event_id = COALESCE(NULLIF(p_json ->> 'graph_event_id', ''), graph_event_id),
    graph_meeting_id = COALESCE(NULLIF(p_json ->> 'graph_meeting_id', ''), graph_meeting_id),
    join_url = COALESCE(NULLIF(p_json ->> 'join_url', ''), join_url),
    organizer_upn = COALESCE(NULLIF(p_json ->> 'organizer_upn', ''), organizer_upn),
    error = NULLIF(left(COALESCE(p_json ->> 'error', ''), 1000), ''),
    payload = COALESCE(p_json -> 'payload', payload),
    updated_at = now()
  WHERE meeting_id = p_meeting RETURNING * INTO link;
  IF link.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_status = 'created' AND link.join_url IS NOT NULL THEN
    UPDATE public.connect_meetings SET provider = 'teams', join_url = link.join_url, updated_at = now()
     WHERE id = p_meeting AND status = 'scheduled';
  END IF;
  PERFORM public.ext_audit('teams_meeting_mark', 'teams_meeting_link', link.id::text, NULL,
    jsonb_build_object('meeting_id', p_meeting, 'status', v_status, 'error', link.error), btrim(p_reason));
  RETURN public.teams_meeting_link_json(link);
END $$;

-- Recording / transcript / attendance sync result. The transcript becomes the minutes only when the
-- admin switch apply_transcript_as_minutes is on and the meeting has no minutes yet (never overwrites).
CREATE OR REPLACE FUNCTION public.teams_meeting_sync_mark(p_meeting uuid, p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.teams_meeting_links%ROWTYPE; v_minutes boolean := false;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.teams_meeting_actor_ok(p_meeting) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.teams_meeting_links SET
    status = CASE WHEN status IN ('created', 'synced') THEN 'synced' ELSE status END,
    graph_meeting_id = COALESCE(NULLIF(p_json ->> 'graph_meeting_id', ''), graph_meeting_id),
    recording_url = COALESCE(NULLIF(p_json ->> 'recording_url', ''), recording_url),
    transcript_url = COALESCE(NULLIF(p_json ->> 'transcript_url', ''), transcript_url),
    transcript_text = COALESCE(NULLIF(left(COALESCE(p_json ->> 'transcript_text', ''), 500000), ''), transcript_text),
    attendance = CASE WHEN jsonb_typeof(p_json -> 'attendance') = 'array' THEN p_json -> 'attendance' ELSE attendance END,
    error = NULLIF(left(COALESCE(p_json ->> 'error', ''), 1000), ''),
    synced_at = now(), updated_at = now()
  WHERE meeting_id = p_meeting RETURNING * INTO link;
  IF link.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF COALESCE((public.teams_config() ->> 'apply_transcript_as_minutes')::boolean, false)
     AND link.transcript_text IS NOT NULL THEN
    UPDATE public.connect_meetings SET minutes = left(link.transcript_text, 20000),
      minutes_at = now(), minutes_by = public.app_actor(), updated_at = now(), version = version + 1
     WHERE id = p_meeting AND minutes IS NULL;
    v_minutes := FOUND;
  END IF;
  PERFORM public.ext_audit('teams_meeting_sync', 'teams_meeting_link', link.id::text, NULL,
    jsonb_build_object('meeting_id', p_meeting, 'recording', link.recording_url IS NOT NULL,
      'transcript', link.transcript_text IS NOT NULL, 'minutes_applied', v_minutes), btrim(p_reason));
  RETURN public.teams_meeting_link_json(link) || jsonb_build_object('minutes_applied', v_minutes);
END $$;

-- Participant (or admin) read of the link: join link, recording, transcript, attendance, status.
CREATE OR REPLACE FUNCTION public.teams_meeting_get(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.teams_meeting_links%ROWTYPE;
BEGIN
  IF NOT (public.app_ctx_get('job_name') = 'teams_dispatch'
       OR public.meeting_is_participant(p_meeting)
       OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  SELECT * INTO link FROM public.teams_meeting_links WHERE meeting_id = p_meeting;
  IF link.id IS NULL THEN RETURN jsonb_build_object('exists', false, 'meeting_id', p_meeting); END IF;
  RETURN jsonb_build_object('exists', true) || public.teams_meeting_link_json(link);
END $$;

-- Connection test result (System Admin only): every test is recorded, pass or fail.
CREATE OR REPLACE FUNCTION public.teams_connection_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.teams_connection_tests%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.teams_connection_tests (ok, detail, created_by)
  VALUES (COALESCE((p_json ->> 'ok')::boolean, false), COALESCE(p_json -> 'detail', '{}'::jsonb), public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('teams_connection_test', 'teams_connection_test', row.id::text, NULL,
    jsonb_build_object('ok', row.ok), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'ok', row.ok, 'detail', row.detail, 'created_at', row.created_at);
END $$;

-- Queued outbound messages + queued meeting links for the dispatch door: the System Admin
-- button, or the signed teams_dispatch scheduler job (every minute; activation alone is enough).
-- Failed dispatch rows retry up to 3 attempts (payload.attempts), then stay failed with the reason.
CREATE OR REPLACE FUNCTION public.teams_queued(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'teams_dispatch' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  RETURN jsonb_build_object(
    'messages', COALESCE((SELECT jsonb_agg(public.teams_message_json(x) ORDER BY x.created_at)
      FROM (SELECT * FROM public.teams_messages WHERE direction = 'outbound'
              AND (status = 'queued'
                   OR (status = 'failed' AND COALESCE((payload ->> 'attempts')::integer, 0) < 3
                       AND processed_at < now() - interval '1 minute'))
            ORDER BY created_at LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))) x), '[]'::jsonb),
    'meeting_ids', COALESCE((SELECT jsonb_agg(x.meeting_id ORDER BY x.created_at)
      FROM (SELECT meeting_id, created_at FROM public.teams_meeting_links WHERE status = 'queued'
            ORDER BY created_at LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))) x), '[]'::jsonb));
END $$;

-- Scheduler mark: records a dispatch attempt; a failure requeues until 3 attempts, then stays failed.
CREATE OR REPLACE FUNCTION public.teams_message_mark_job(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.teams_messages%ROWTYPE; v_attempts integer;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'teams_dispatch' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed teams_dispatch job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT COALESCE((payload ->> 'attempts')::integer, 0) + 1 INTO v_attempts
    FROM public.teams_messages WHERE id = p_id;
  UPDATE public.teams_messages SET
    status = CASE WHEN p_status = 'failed' AND v_attempts < 3 THEN 'queued' ELSE p_status END,
    note = p_note, processed_at = now(),
    payload = payload || jsonb_build_object('attempts', v_attempts)
   WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('teams_message_dispatch', 'teams_message', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'attempts', v_attempts, 'note', p_note), 'Teams dispatch scheduler.');
  RETURN public.teams_message_json(row);
END $$;

-- Queue one outbound Teams message from a trigger; never breaks the write that fired it.
CREATE OR REPLACE FUNCTION public.teams_queue_event(p_event text, p_dedup text, p_title text, p_text text,
  p_local text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.teams_config(); notify jsonb := cfg -> 'notify_on';
BEGIN
  IF NOT public.ext_enabled('teams') THEN RETURN; END IF;
  IF notify IS NOT NULL AND jsonb_typeof(notify) = 'array'
     AND NOT (notify @> jsonb_build_array(p_event)) THEN RETURN; END IF;
  BEGIN
    INSERT INTO public.teams_messages (direction, channel, team_name, entity_type, local_id, event_type,
      title, text, status, dedup_key, payload)
    VALUES ('outbound', COALESCE(NULLIF(cfg ->> 'channel', ''), 'unknown'), NULLIF(cfg ->> 'team_name', ''),
      NULL, p_local, p_event, left(p_title, 300), left(p_text, 2000), 'queued', p_dedup,
      COALESCE(p_payload, '{}'::jsonb))
    ON CONFLICT (dedup_key) DO NOTHING;
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN; -- the guarded table refused outside its doors; the source write still stands
  END;
END $$;

-- Decision events through the general framework: the integration outbox (when its switch is on)
-- plus the Teams queue. A decision is recorded first; delivery is the dispatch door's job.
CREATE OR REPLACE FUNCTION public.teams_decision_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_title text;
BEGIN
  IF public.integration_outbox_enabled() THEN
    INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
    VALUES ('connect_meeting_decisions', NEW.id, 'upsert',
      jsonb_build_object('event_type', 'meeting_decision', 'meeting_id', NEW.meeting_id,
        'decision_id', NEW.id, 'position', NEW.position, 'body', NEW.body));
  END IF;
  IF COALESCE((public.teams_config() ->> 'post_decisions')::boolean, true) THEN
    SELECT title INTO v_title FROM public.connect_meetings WHERE id = NEW.meeting_id;
    PERFORM public.teams_queue_event('meeting_decision', 'decision:' || NEW.id::text,
      COALESCE(v_title, 'Meeting') || ' — decision ' || NEW.position::text, NEW.body,
      NEW.meeting_id::text, jsonb_build_object('decision_id', NEW.id, 'meeting_id', NEW.meeting_id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS teams_decision_event_trg ON public.connect_meeting_decisions;
CREATE TRIGGER teams_decision_event_trg AFTER INSERT ON public.connect_meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION public.teams_decision_event();

-- Meeting created / cancelled events, and the automatic Teams meeting queue when the admin switch
-- auto_create_meetings is on and the meeting provider is teams.
CREATE OR REPLACE FUNCTION public.teams_meeting_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.teams_queue_event('meeting_created', 'meeting-created:' || NEW.id::text,
      NEW.title, 'Meeting scheduled.', NEW.id::text, jsonb_build_object('meeting_id', NEW.id));
    IF NEW.provider = 'teams'
       AND COALESCE((public.teams_config() ->> 'auto_create_meetings')::boolean, false)
       AND public.ext_enabled('teams') THEN
      BEGIN
        INSERT INTO public.teams_meeting_links (meeting_id, status, organizer_upn)
        VALUES (NEW.id, 'queued', NULLIF(public.teams_config() ->> 'organizer_upn', ''))
        ON CONFLICT (meeting_id) DO NOTHING;
      EXCEPTION WHEN insufficient_privilege THEN
        NULL;
      END;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    PERFORM public.teams_queue_event('meeting_cancelled', 'meeting-cancelled:' || NEW.id::text,
      NEW.title, 'Meeting cancelled.', NEW.id::text, jsonb_build_object('meeting_id', NEW.id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS teams_meeting_event_trg ON public.connect_meetings;
CREATE TRIGGER teams_meeting_event_trg AFTER INSERT OR UPDATE OF status ON public.connect_meetings
  FOR EACH ROW EXECUTE FUNCTION public.teams_meeting_event();

-- Data reset: KEEP (integration links and connection-test history are organisation records).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('teams_meeting_links' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''teams_meeting_links'', ''teams_connection_tests'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['teams_config()', 'teams_meeting_link_json(teams_meeting_links)',
      'teams_meeting_actor_ok(uuid)', 'teams_meeting_begin(uuid,text)', 'teams_meeting_mark(uuid,jsonb,text)',
      'teams_meeting_sync_mark(uuid,jsonb,text)', 'teams_meeting_get(uuid)', 'teams_connection_record(jsonb,text)',
      'teams_queued(integer)', 'teams_message_mark_job(uuid,text,text)',
      'teams_queue_event(text,text,text,text,text,jsonb)',
      'teams_decision_event()', 'teams_meeting_event()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION teams_meeting_begin(uuid, text), teams_meeting_mark(uuid, jsonb, text),
      teams_meeting_sync_mark(uuid, jsonb, text), teams_meeting_get(uuid),
      teams_connection_record(jsonb, text), teams_queued(integer),
      teams_message_mark_job(uuid, text, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('teams_graph_complete_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'teams_graph_complete',
          'tables', jsonb_build_array('teams_meeting_links', 'teams_connection_tests')),
        'Teams Graph completion (migration 99986).');
