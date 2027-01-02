-- 99988_external_integrations_zoom: Zoom as an external integration kind (off by default).
-- Mirror: db/sql/99988_external_integrations_zoom.sql (kept identical to
-- prisma/migrations/99988_external_integrations_zoom/migration.sql).
--
-- WHAT THIS CHANGES. Zoom joins the external integrations (migration 4296) as kind 'zoom', on the
-- same framework as Teams (9619): nothing works until a System Admin enters the data in
-- Settings > Integrations and flips the toggle. After that data entry everything is activation-only.
--   * Settings: 'zoom' joins the kind list (display order 20). Config (never secret): auth_mode
--     (server_to_server | oauth), account_id, client_id, host_email, api_base_url, oauth_base_url,
--     timezone, auto_create_on_meeting, decision_notify, recording_enabled, transcript_enabled,
--     waiting_room, join_before_host, mute_upon_entry, approval_type, registration_required,
--     notify_on. The secret is one JSON envelope, stored encrypted and never returned:
--     {"client_secret": "...", "webhook_secret_token": "..."}.
--     Enabling needs client_id (service check) and the secret (existing ext_setting_save rule);
--     server_to_server also needs account_id.
--   * OAuth: Server-to-Server OAuth (account_credentials grant) is the default; user OAuth
--     (authorization_code + refresh) is supported too. The OAuth token envelope is stored encrypted
--     in zoom_oauth_tokens (never returned); authorization states are stored hashed, single-use,
--     expiring (zoom_oauth_states).
--   * Meetings: zoom_meetings rows are created through the Zoom API by the service (create, invite
--     registrants, cancel) and linked to a Connect meeting (connect_meeting_id) and/or any framework
--     entity (entity_type + local_id, including 'decision'), so a steering-committee decision taken
--     in a Connect meeting is linked through the framework, never through a Zoom-only copy.
--   * Invites: zoom_invites (registrants) with per-invite status; a provider failure is recorded,
--     never lost. Artifacts: zoom_artifacts holds cloud-recording files and transcripts synced from
--     Zoom (recording.completed webhook or an admin sync), which feed the meeting minutes.
--   * Triggers: when Zoom is enabled with auto_create_on_meeting, inserting/updating a Connect
--     meeting with provider 'zoom' and no join link enqueues a zoom_sync_queue row; a decision added
--     to a Connect meeting enqueues a decision_link row when decision_notify is on. The queue is
--     processed automatically by the zoom_sync worker (job_registry, seeded ON, every minute;
--     the admin endpoint is only an override), claiming rows atomically so no meeting or
--     decision is dropped or sent twice: dedup_key is unique per Connect meeting / decision.
--   * Attendance: zoom_attendance holds actual participants, synced from the Zoom
--     past-meetings participants API (admin sync door) and from signed
--     meeting.participant_joined/left webhooks, linked to the Zoom meeting row.
--   * Connection test and OAuth connect work configured-but-off (before activation);
--     meetings, invites, recordings, attendance, queue and webhook refuse while off.
--   * Webhook: POST /integrations/zoom/webhook (public) verifies Zoom's signature
--     (v0=HMAC-SHA256("v0:{timestamp}:{raw body}", webhook_secret_token)) and answers Zoom's
--     endpoint.url_validation challenge; events land in zoom_events as the signed job zoom_inbound,
--     deduplicated by the signed bytes.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations:
-- the settings-kind CHECK is rebuilt additively from the kinds already present plus 'zoom', and
-- ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef() (9611 style), so
-- no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed, 'zoom' is added.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  c record;
  m text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO old_def FROM pg_constraint
   WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%scim%' LIMIT 1;
  IF old_def IS NOT NULL THEN
    FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
      IF NOT (m[1] = ANY(kinds)) THEN kinds := kinds || m[1]; END IF;
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
      EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END IF;
  IF NOT ('zoom' = ANY(kinds)) THEN kinds := array_append(kinds, 'zoom'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('zoom', 20) to the kind list (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''zoom''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''zoom'', 20)');
  END IF;
END $$;

-- ext_setting_save(): accept 'zoom' (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''zoom''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''zoom'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.zoom_meetings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connect_meeting_id uuid REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE SET NULL,
  entity_type        text CHECK (entity_type IN ('task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting')),
  local_id           text CHECK (local_id IS NULL OR char_length(btrim(local_id)) BETWEEN 1 AND 200),
  zoom_meeting_id    text,
  topic              text NOT NULL CHECK (char_length(btrim(topic)) BETWEEN 1 AND 200),
  agenda             text NOT NULL DEFAULT '' CHECK (char_length(agenda) <= 2000),
  starts_at          timestamptz,
  duration_minutes   integer CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 1440),
  timezone           text,
  host_email         text,
  join_url           text CHECK (join_url IS NULL OR join_url ~ '^https://'),
  start_url          text CHECK (start_url IS NULL OR start_url ~ '^https://'),
  status             text NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued', 'creating', 'scheduled', 'started', 'ended', 'cancelled', 'failed')),
  dedup_key          text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  payload            jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  note               text,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zoom_meetings_connect_idx ON public.zoom_meetings (connect_meeting_id);
CREATE INDEX IF NOT EXISTS zoom_meetings_entity_idx ON public.zoom_meetings (entity_type, local_id);
CREATE INDEX IF NOT EXISTS zoom_meetings_zoom_id_idx ON public.zoom_meetings (zoom_meeting_id);

CREATE TABLE IF NOT EXISTS public.zoom_invites (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zoom_meeting_id uuid NOT NULL REFERENCES public.zoom_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  email           text NOT NULL CHECK (char_length(btrim(email)) BETWEEN 3 AND 320),
  name            text NOT NULL DEFAULT '' CHECK (char_length(name) <= 200),
  role            text NOT NULL DEFAULT 'required' CHECK (role IN ('organizer', 'required', 'optional')),
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'invited', 'registered', 'failed')),
  registrant_id   text,
  join_url        text CHECK (join_url IS NULL OR join_url ~ '^https://'),
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zoom_meeting_id, email)
);

CREATE TABLE IF NOT EXISTS public.zoom_artifacts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zoom_meeting_id uuid REFERENCES public.zoom_meetings(id) ON UPDATE CASCADE ON DELETE SET NULL,
  zoom_meeting_ref text,
  kind            text NOT NULL CHECK (kind IN ('recording', 'transcript', 'chat', 'summary')),
  zoom_file_id    text,
  file_type       text,
  download_url    text CHECK (download_url IS NULL OR download_url ~ '^https://'),
  transcript_text text CHECK (transcript_text IS NULL OR char_length(transcript_text) <= 200000),
  status          text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'pending', 'failed')),
  dedup_key       text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zoom_artifacts_meeting_idx ON public.zoom_artifacts (zoom_meeting_id, kind);

CREATE TABLE IF NOT EXISTS public.zoom_attendance (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zoom_meeting_id uuid REFERENCES public.zoom_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  zoom_meeting_ref text,
  participant_key text NOT NULL CHECK (char_length(btrim(participant_key)) BETWEEN 1 AND 512),
  email           text CHECK (email IS NULL OR char_length(btrim(email)) BETWEEN 3 AND 320),
  name            text CHECK (name IS NULL OR char_length(name) <= 200),
  join_time       timestamptz,
  leave_time      timestamptz,
  duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  source          text NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'webhook')),
  dedup_key       text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zoom_attendance_meeting_idx ON public.zoom_attendance (zoom_meeting_id);

CREATE TABLE IF NOT EXISTS public.zoom_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type   text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 120),
  zoom_meeting_ref text,
  status       text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'duplicate')),
  dedup_key    text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  payload      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

-- Trigger-written queue: deliberately NOT ext_guarded, because the Connect-meeting and decision
-- triggers run in the signed-in user's path, not the admin path. RLS still closes it to the app.
CREATE TABLE IF NOT EXISTS public.zoom_sync_queue (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL CHECK (kind IN ('create_meeting', 'decision_link')),
  connect_meeting_id uuid REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  decision_id     uuid,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'processed', 'failed')),
  dedup_key       text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  note            text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  claimed_at      timestamptz,
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  processed_at    timestamptz
);

-- Written decision link: one row per Connect-meeting decision, bound to its Zoom meeting row
-- when one exists (filled in later by zoom_meeting_mark when the meeting is created after the
-- decision). Steering-committee decisions never land here: bridge E (#4050) owns them through
-- the outbound framework event steering_decision with dedupe steering_decision:{decision_id},
-- and zoom_enqueue_decision skips steering-linked meetings, so there is no parallel path.
CREATE TABLE IF NOT EXISTS public.zoom_decision_links (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id        uuid UNIQUE,
  connect_meeting_id uuid REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE SET NULL,
  zoom_meeting_id    uuid REFERENCES public.zoom_meetings(id) ON UPDATE CASCADE ON DELETE SET NULL,
  dedup_key          text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  status             text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked', 'linked_no_meeting')),
  payload            jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zoom_decision_links_meeting_idx ON public.zoom_decision_links (connect_meeting_id);

CREATE TABLE IF NOT EXISTS public.zoom_oauth_tokens (
  id         integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  token_enc  text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.zoom_oauth_states (
  state_hash text PRIMARY KEY CHECK (char_length(state_hash) = 64),
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Explicit (static) RLS enable+force for every Zoom table: 99988 sorts after the 9979
-- blanket force, so these tables cannot rely on it; the dynamic loop below repeats it
-- idempotently, and the static RLS-coverage gate reads these statements.
ALTER TABLE public.zoom_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_meetings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_invites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_artifacts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_attendance FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_sync_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_sync_queue FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_decision_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_decision_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_oauth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_oauth_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoom_oauth_states FORCE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['zoom_meetings', 'zoom_invites', 'zoom_artifacts', 'zoom_attendance', 'zoom_events',
      'zoom_decision_links', 'zoom_oauth_tokens', 'zoom_oauth_states'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['zoom_meetings', 'zoom_invites', 'zoom_artifacts', 'zoom_attendance', 'zoom_events',
      'zoom_sync_queue', 'zoom_decision_links', 'zoom_oauth_tokens', 'zoom_oauth_states'] LOOP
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

-- Write proof for the Zoom doors: a signed-in person with the integration write right, or the
-- signed zoom_sync background job (no person) that drains the queue automatically.
CREATE OR REPLACE FUNCTION public.zoom_require_write_or_job() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') = 'zoom_sync' THEN RETURN; END IF;
  PERFORM public.ext_require_write();
END $$;

CREATE OR REPLACE FUNCTION public.zoom_meeting_json(p public.zoom_meetings) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'connect_meeting_id', p.connect_meeting_id,
    'entity_type', p.entity_type, 'local_id', p.local_id, 'zoom_meeting_id', p.zoom_meeting_id,
    'topic', p.topic, 'agenda', p.agenda, 'starts_at', p.starts_at,
    'duration_minutes', p.duration_minutes, 'timezone', p.timezone, 'host_email', p.host_email,
    'join_url', p.join_url, 'status', p.status, 'note', p.note,
    'invites', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email,
        'name', i.name, 'role', i.role, 'status', i.status, 'registrant_id', i.registrant_id,
        'join_url', i.join_url, 'note', i.note) ORDER BY i.email)
      FROM public.zoom_invites i WHERE i.zoom_meeting_id = p.id), '[]'::jsonb),
    'artifacts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind,
        'zoom_file_id', a.zoom_file_id, 'file_type', a.file_type, 'status', a.status,
        'has_transcript', a.transcript_text IS NOT NULL,
        'transcript_text', a.transcript_text, 'created_at', a.created_at) ORDER BY a.created_at)
      FROM public.zoom_artifacts a WHERE a.zoom_meeting_id = p.id), '[]'::jsonb),
    'attendance', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'email', a.email,
        'name', a.name, 'join_time', a.join_time, 'leave_time', a.leave_time,
        'duration_seconds', a.duration_seconds, 'source', a.source) ORDER BY a.join_time NULLS LAST, a.email)
      FROM public.zoom_attendance a WHERE a.zoom_meeting_id = p.id), '[]'::jsonb),
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

-- Server-only create record (admin/automation): the API then calls Zoom and marks the result.
CREATE OR REPLACE FUNCTION public.zoom_meeting_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_meetings%ROWTYPE; v_claimed boolean := false;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  IF NULLIF(btrim(COALESCE(p_json->>'topic', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A topic is required.'));
  END IF;
  IF NULLIF(btrim(COALESCE(p_json->>'dedup_key', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A dedup key is required.'));
  END IF;
  -- Atomic create claim: exactly one caller (worker, manual endpoint, or a concurrent retry
  -- with the same dedup_key) transitions the row to 'creating' and may call the provider.
  -- Everyone else gets claimed=false with the existing row and must not call Zoom again.
  -- A failed row, or a 'creating' claim abandoned for over 15 minutes, can be reclaimed.
  INSERT INTO public.zoom_meetings (connect_meeting_id, entity_type, local_id, topic, agenda,
    starts_at, duration_minutes, timezone, host_email, status, dedup_key, payload, created_by)
  VALUES (NULLIF(p_json->>'connect_meeting_id', '')::uuid, NULLIF(p_json->>'entity_type', ''),
    NULLIF(btrim(COALESCE(p_json->>'local_id', '')), ''), left(btrim(p_json->>'topic'), 200),
    left(COALESCE(p_json->>'agenda', ''), 2000),
    NULLIF(p_json->>'starts_at', '')::timestamptz,
    NULLIF(p_json->>'duration_minutes', '')::integer,
    NULLIF(btrim(COALESCE(p_json->>'timezone', '')), ''),
    NULLIF(btrim(COALESCE(p_json->>'host_email', '')), ''), 'creating',
    btrim(p_json->>'dedup_key'), COALESCE(p_json->'payload', '{}'::jsonb), public.app_actor())
  ON CONFLICT (dedup_key) DO UPDATE SET status = 'creating', updated_at = now(),
    connect_meeting_id = COALESCE(EXCLUDED.connect_meeting_id, public.zoom_meetings.connect_meeting_id)
  WHERE public.zoom_meetings.status IN ('queued', 'failed')
     OR (public.zoom_meetings.status = 'creating'
         AND public.zoom_meetings.updated_at < now() - interval '15 minutes')
  RETURNING * INTO row;
  IF FOUND THEN
    v_claimed := true;
  ELSE
    SELECT * INTO row FROM public.zoom_meetings WHERE dedup_key = btrim(p_json->>'dedup_key');
  END IF;
  PERFORM public.ext_audit('zoom_meeting_create', 'zoom_meeting', row.id::text, NULL,
    jsonb_build_object('topic', row.topic, 'connect_meeting_id', row.connect_meeting_id,
      'entity_type', row.entity_type, 'local_id', row.local_id, 'claimed', v_claimed), btrim(p_reason));
  RETURN public.zoom_meeting_json(row) || jsonb_build_object('claimed', v_claimed);
END $$;

-- Server-only: records the Zoom API result and links the join URL back to the Connect meeting.
CREATE OR REPLACE FUNCTION public.zoom_meeting_mark(p_id uuid, p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_meetings%ROWTYPE;
BEGIN
  PERFORM public.zoom_require_write_or_job();
  UPDATE public.zoom_meetings SET
    status = COALESCE(NULLIF(p_json->>'status', ''), status),
    zoom_meeting_id = COALESCE(NULLIF(p_json->>'zoom_meeting_id', ''), zoom_meeting_id),
    join_url = COALESCE(NULLIF(p_json->>'join_url', ''), join_url),
    start_url = COALESCE(NULLIF(p_json->>'start_url', ''), start_url),
    note = COALESCE(p_json->>'note', note),
    updated_at = now()
   WHERE id = p_id RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.connect_meeting_id IS NOT NULL AND row.join_url IS NOT NULL THEN
    UPDATE public.connect_meetings
       SET provider = 'zoom', join_url = row.join_url, updated_at = now()
     WHERE id = row.connect_meeting_id AND status = 'scheduled';
  END IF;
  IF row.connect_meeting_id IS NOT NULL AND row.zoom_meeting_id IS NOT NULL THEN
    UPDATE public.zoom_decision_links
       SET zoom_meeting_id = row.id, status = 'linked', updated_at = now()
     WHERE connect_meeting_id = row.connect_meeting_id AND zoom_meeting_id IS NULL;
  END IF;
  PERFORM public.ext_audit('zoom_meeting_mark', 'zoom_meeting', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'zoom_meeting_id', row.zoom_meeting_id), 'Zoom API result.');
  RETURN public.zoom_meeting_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_invite_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_invites%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.zoom_invites (zoom_meeting_id, email, name, role, status, registrant_id, join_url, note)
  VALUES ((p_json->>'zoom_meeting_id')::uuid, lower(btrim(p_json->>'email')),
    left(COALESCE(p_json->>'name', ''), 200), COALESCE(NULLIF(p_json->>'role', ''), 'required'),
    COALESCE(NULLIF(p_json->>'status', ''), 'queued'),
    NULLIF(p_json->>'registrant_id', ''), NULLIF(p_json->>'join_url', ''), p_json->>'note')
  ON CONFLICT (zoom_meeting_id, email) DO UPDATE SET
    name = EXCLUDED.name, role = EXCLUDED.role, status = EXCLUDED.status,
    registrant_id = COALESCE(EXCLUDED.registrant_id, public.zoom_invites.registrant_id),
    join_url = COALESCE(EXCLUDED.join_url, public.zoom_invites.join_url),
    note = EXCLUDED.note, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('zoom_invite_record', 'zoom_invite', row.id::text, NULL,
    jsonb_build_object('email', row.email, 'status', row.status), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'zoom_meeting_id', row.zoom_meeting_id, 'email', row.email,
    'name', row.name, 'role', row.role, 'status', row.status,
    'registrant_id', row.registrant_id, 'join_url', row.join_url, 'note', row.note);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_artifact_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_artifacts%ROWTYPE; v_meeting uuid;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'zoom_inbound' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed zoom_inbound job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  v_meeting := NULLIF(p_json->>'zoom_meeting_id', '')::uuid;
  IF v_meeting IS NULL AND NULLIF(p_json->>'zoom_meeting_ref', '') IS NOT NULL THEN
    SELECT id INTO v_meeting FROM public.zoom_meetings
     WHERE zoom_meeting_id = p_json->>'zoom_meeting_ref' ORDER BY created_at DESC LIMIT 1;
  END IF;
  INSERT INTO public.zoom_artifacts (zoom_meeting_id, zoom_meeting_ref, kind, zoom_file_id,
    file_type, download_url, transcript_text, status, dedup_key, payload)
  VALUES (v_meeting, NULLIF(p_json->>'zoom_meeting_ref', ''), p_json->>'kind',
    NULLIF(p_json->>'zoom_file_id', ''), NULLIF(p_json->>'file_type', ''),
    NULLIF(p_json->>'download_url', ''), left(p_json->>'transcript_text', 200000),
    COALESCE(NULLIF(p_json->>'status', ''), 'available'), btrim(p_json->>'dedup_key'),
    COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO UPDATE SET
    zoom_meeting_id = COALESCE(EXCLUDED.zoom_meeting_id, public.zoom_artifacts.zoom_meeting_id),
    download_url = COALESCE(EXCLUDED.download_url, public.zoom_artifacts.download_url),
    transcript_text = COALESCE(EXCLUDED.transcript_text, public.zoom_artifacts.transcript_text),
    status = EXCLUDED.status, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('zoom_artifact_record', 'zoom_artifact', row.id::text, NULL,
    jsonb_build_object('kind', row.kind, 'status', row.status), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'zoom_meeting_id', row.zoom_meeting_id, 'kind', row.kind,
    'zoom_file_id', row.zoom_file_id, 'file_type', row.file_type, 'status', row.status,
    'has_transcript', row.transcript_text IS NOT NULL);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_attendance_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_attendance%ROWTYPE; v_meeting uuid;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('zoom_sync', 'zoom_inbound') THEN
    PERFORM public.ext_require_write();
  END IF;
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.calc_require_reason(p_reason);
  v_meeting := NULLIF(p_json->>'zoom_meeting_id', '')::uuid;
  IF v_meeting IS NULL AND NULLIF(p_json->>'zoom_meeting_ref', '') IS NOT NULL THEN
    SELECT id INTO v_meeting FROM public.zoom_meetings
     WHERE zoom_meeting_id = p_json->>'zoom_meeting_ref' ORDER BY created_at DESC LIMIT 1;
  END IF;
  INSERT INTO public.zoom_attendance (zoom_meeting_id, zoom_meeting_ref, participant_key,
    email, name, join_time, leave_time, duration_seconds, source, dedup_key, payload)
  VALUES (v_meeting, NULLIF(p_json->>'zoom_meeting_ref', ''), btrim(p_json->>'participant_key'),
    NULLIF(lower(btrim(COALESCE(p_json->>'email', ''))), ''), NULLIF(p_json->>'name', ''),
    NULLIF(p_json->>'join_time', '')::timestamptz, NULLIF(p_json->>'leave_time', '')::timestamptz,
    NULLIF(p_json->>'duration_seconds', '')::integer,
    COALESCE(NULLIF(p_json->>'source', ''), 'api'), btrim(p_json->>'dedup_key'),
    COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO UPDATE SET
    zoom_meeting_id = COALESCE(EXCLUDED.zoom_meeting_id, public.zoom_attendance.zoom_meeting_id),
    email = COALESCE(EXCLUDED.email, public.zoom_attendance.email),
    name = COALESCE(EXCLUDED.name, public.zoom_attendance.name),
    join_time = COALESCE(public.zoom_attendance.join_time, EXCLUDED.join_time),
    leave_time = COALESCE(EXCLUDED.leave_time, public.zoom_attendance.leave_time),
    duration_seconds = COALESCE(EXCLUDED.duration_seconds, public.zoom_attendance.duration_seconds),
    payload = EXCLUDED.payload, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('zoom_attendance_record', 'zoom_attendance', row.id::text, NULL,
    jsonb_build_object('email', row.email, 'source', row.source), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'zoom_meeting_id', row.zoom_meeting_id,
    'email', row.email, 'name', row.name, 'source', row.source);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_meetings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'zoom_sync'
     AND NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(public.zoom_meeting_json(m) ORDER BY m.created_at DESC)
      FROM (SELECT * FROM public.zoom_meetings ORDER BY created_at DESC LIMIT 200) m), '[]'::jsonb),
    'queue', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind,
        'connect_meeting_id', q.connect_meeting_id, 'decision_id', q.decision_id,
        'payload', q.payload, 'status', q.status, 'note', q.note, 'created_at', q.created_at)
        ORDER BY q.created_at)
      FROM (SELECT * FROM public.zoom_sync_queue WHERE status = 'queued'
             ORDER BY created_at LIMIT 200) q), '[]'::jsonb),
    'events', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type,
        'zoom_meeting_ref', e.zoom_meeting_ref, 'status', e.status, 'note', e.note,
        'created_at', e.created_at) ORDER BY e.created_at DESC)
      FROM (SELECT * FROM public.zoom_events ORDER BY created_at DESC LIMIT 100) e), '[]'::jsonb),
    'decision_links', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id,
        'decision_id', l.decision_id, 'connect_meeting_id', l.connect_meeting_id,
        'zoom_meeting_id', l.zoom_meeting_id, 'status', l.status, 'created_at', l.created_at)
        ORDER BY l.created_at DESC)
      FROM (SELECT * FROM public.zoom_decision_links ORDER BY created_at DESC LIMIT 200) l), '[]'::jsonb));
END $$;

-- Atomic claim for the automatic worker and the manual override alike: SKIP LOCKED hands each
-- queued row to exactly one caller; a claim abandoned for over 15 minutes is reclaimed, so a
-- crashed worker never strands a meeting or a decision.
CREATE OR REPLACE FUNCTION public.zoom_queue_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  WITH picked AS (
      SELECT id FROM public.zoom_sync_queue
       WHERE (status = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
          OR (status = 'processing' AND claimed_at < now() - interval '15 minutes')
       ORDER BY created_at
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
       FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE public.zoom_sync_queue q
         SET status = 'processing', claimed_at = now()
        FROM picked WHERE q.id = picked.id
      RETURNING q.*)
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind,
        'connect_meeting_id', c.connect_meeting_id, 'decision_id', c.decision_id,
        'payload', c.payload, 'status', c.status, 'dedup_key', c.dedup_key,
        'attempts', c.attempts, 'created_at', c.created_at)
        ORDER BY c.created_at)
      INTO items
      FROM claimed c;
  RETURN jsonb_build_object('items', COALESCE(items, '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.zoom_queue_mark(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_sync_queue%ROWTYPE;
BEGIN
  PERFORM public.zoom_require_write_or_job();
  IF p_status NOT IN ('processed', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  -- Transient failure is retried, never dropped: up to 5 attempts with backoff
  -- (30s, 1m, 2m, 4m), then terminal 'failed' with the note kept for the admin.
  UPDATE public.zoom_sync_queue SET
    attempts = CASE WHEN p_status = 'failed' THEN attempts + 1 ELSE attempts END,
    status = CASE WHEN p_status = 'failed' AND attempts + 1 < 5 THEN 'queued' ELSE p_status END,
    next_attempt_at = CASE WHEN p_status = 'failed' AND attempts + 1 < 5
      THEN now() + (interval '30 seconds' * power(2, attempts)) ELSE NULL END,
    note = p_note,
    processed_at = CASE WHEN p_status = 'processed' OR attempts + 1 >= 5 THEN now() ELSE NULL END
   WHERE id = p_id AND status IN ('queued', 'processing') RETURNING * INTO row;
  IF NOT FOUND THEN
    -- Already finished by the other path (worker vs manual override): a duplicate, never re-sent.
    SELECT * INTO row FROM public.zoom_sync_queue WHERE id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'status', row.status,
      'note', row.note, 'duplicate', true);
  END IF;
  PERFORM public.ext_audit('zoom_queue_mark', 'zoom_sync_queue', row.id::text, NULL,
    jsonb_build_object('kind', row.kind, 'status', row.status, 'attempts', row.attempts), 'Zoom queue result.');
  RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'status', row.status, 'note', row.note,
    'attempts', row.attempts, 'next_attempt_at', row.next_attempt_at,
    'retry_scheduled', row.status = 'queued');
END $$;

-- Writes the decision link (one row per decision): binds the Connect-meeting decision to the
-- Zoom meeting row for that Connect meeting when one exists, otherwise records the link as
-- linked_no_meeting and zoom_meeting_mark fills it in when the meeting is created.
CREATE OR REPLACE FUNCTION public.zoom_decision_link(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_decision_links%ROWTYPE; v_zoom uuid;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  IF NULLIF(btrim(COALESCE(p_json->>'dedup_key', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A dedup key is required.'));
  END IF;
  SELECT id INTO v_zoom FROM public.zoom_meetings
   WHERE connect_meeting_id = NULLIF(p_json->>'connect_meeting_id', '')::uuid
     AND zoom_meeting_id IS NOT NULL AND status IN ('scheduled', 'started', 'ended')
   ORDER BY created_at DESC LIMIT 1;
  INSERT INTO public.zoom_decision_links (decision_id, connect_meeting_id, zoom_meeting_id,
    dedup_key, status, payload)
  VALUES (NULLIF(p_json->>'decision_id', '')::uuid,
    NULLIF(p_json->>'connect_meeting_id', '')::uuid, v_zoom,
    btrim(p_json->>'dedup_key'),
    CASE WHEN v_zoom IS NULL THEN 'linked_no_meeting' ELSE 'linked' END,
    COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO UPDATE SET
    zoom_meeting_id = COALESCE(EXCLUDED.zoom_meeting_id, public.zoom_decision_links.zoom_meeting_id),
    status = CASE WHEN COALESCE(EXCLUDED.zoom_meeting_id, public.zoom_decision_links.zoom_meeting_id)
      IS NULL THEN 'linked_no_meeting' ELSE 'linked' END,
    updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('zoom_decision_link', 'zoom_decision_link', row.id::text, NULL,
    jsonb_build_object('decision_id', row.decision_id, 'connect_meeting_id', row.connect_meeting_id,
      'zoom_meeting_id', row.zoom_meeting_id, 'status', row.status), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'decision_id', row.decision_id,
    'connect_meeting_id', row.connect_meeting_id, 'zoom_meeting_id', row.zoom_meeting_id,
    'status', row.status);
END $$;

-- Server-only inbound door: the API verified Zoom's webhook signature first. A redelivery is a
-- duplicate, never processed twice; meeting lifecycle and recording events update the linked rows.
CREATE OR REPLACE FUNCTION public.zoom_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.zoom_events%ROWTYPE; v_type text := COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'unknown');
  v_ref text := NULLIF(btrim(COALESCE(p_json->>'zoom_meeting_ref', '')), '');
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'zoom_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed zoom_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('zoom');
  INSERT INTO public.zoom_events (event_type, zoom_meeting_ref, dedup_key, payload)
  VALUES (left(v_type, 120), v_ref, btrim(p_json->>'dedup_key'), COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  IF v_ref IS NOT NULL AND v_type IN ('meeting.started', 'meeting.ended', 'meeting.deleted') THEN
    UPDATE public.zoom_meetings SET
      status = CASE v_type WHEN 'meeting.started' THEN 'started'
                           WHEN 'meeting.ended' THEN 'ended' ELSE 'cancelled' END,
      updated_at = now()
     WHERE zoom_meeting_id = v_ref AND status NOT IN ('cancelled', 'failed');
  END IF;
  UPDATE public.zoom_events SET status = 'processed', processed_at = now(),
    note = CASE WHEN v_ref IS NULL THEN 'unlinked: no Zoom meeting id in the event'
                ELSE 'linked to Zoom meeting ' || v_ref END
   WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('zoom_event_inbound', 'zoom_event', ev.id::text, NULL,
    jsonb_build_object('event_type', ev.event_type, 'zoom_meeting_ref', ev.zoom_meeting_ref, 'note', ev.note),
    'Inbound Zoom webhook.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

-- OAuth state + token doors. States are hashed, single-use and expiring; tokens stay encrypted.
CREATE OR REPLACE FUNCTION public.zoom_oauth_state_create(p_state_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- OAuth connect is allowed configured-but-off (before activation); the write right and the
  -- audited reason are still required, and the state stays hashed, single-use and expiring.
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.zoom_oauth_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.zoom_oauth_states (state_hash, created_by, expires_at)
  VALUES (p_state_hash, public.app_actor(), now() + interval '10 minutes');
  PERFORM public.ext_audit('zoom_oauth_state_create', 'zoom_oauth', 'state', NULL, '{}'::jsonb, btrim(p_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_oauth_state_consume(p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.zoom_oauth_states%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'zoom_oauth' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed zoom_oauth job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.zoom_oauth_states SET used_at = now()
   WHERE state_hash = p_state_hash AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed',
    jsonb_build_object('detail', 'The OAuth state is unknown, used, or expired.')); END IF;
  RETURN jsonb_build_object('ok', true, 'created_by', row.created_by);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_token_save(p_token_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') NOT IN ('zoom_oauth', 'zoom_sync') THEN
      RAISE EXCEPTION 'permission denied: this door runs only as a signed zoom job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
  END IF;
  INSERT INTO public.zoom_oauth_tokens (id, token_enc) VALUES (1, p_token_enc)
  ON CONFLICT (id) DO UPDATE SET token_enc = EXCLUDED.token_enc, updated_at = now();
  PERFORM public.ext_audit('zoom_token_save', 'zoom_oauth', 'token', NULL, '{}'::jsonb,
    left(COALESCE(p_reason, 'Zoom OAuth token stored.'), 2000));
  RETURN jsonb_build_object('ok', true, 'has_token', true);
END $$;

-- Full configuration delete: wiping the Zoom settings also wipes the stored OAuth token and
-- every pending authorization state, so re-configuring in oauth mode starts unconnected and
-- can never resurrect the deleted connection. Admin write right and audited reason required.
CREATE OR REPLACE FUNCTION public.zoom_oauth_clear(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tokens integer; states integer;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.zoom_oauth_tokens;
  GET DIAGNOSTICS tokens = ROW_COUNT;
  DELETE FROM public.zoom_oauth_states;
  GET DIAGNOSTICS states = ROW_COUNT;
  PERFORM public.ext_audit('zoom_oauth_clear', 'zoom_oauth', 'token', NULL,
    jsonb_build_object('tokens_cleared', tokens, 'states_cleared', states), btrim(p_reason));
  RETURN jsonb_build_object('ok', true, 'tokens_cleared', tokens, 'states_cleared', states);
END $$;

CREATE OR REPLACE FUNCTION public.zoom_token_read() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') NOT IN ('zoom_oauth', 'zoom_sync') THEN
      RAISE EXCEPTION 'permission denied: this door runs only as a signed zoom job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
  END IF;
  RETURN jsonb_build_object('token_enc',
    (SELECT token_enc FROM public.zoom_oauth_tokens WHERE id = 1));
END $$;

-- Triggers: framework events enqueue Zoom work only while Zoom is enabled and the admin opted in.
CREATE OR REPLACE FUNCTION public.zoom_enqueue_meeting() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF NEW.provider = 'zoom' AND NEW.status = 'scheduled' AND NEW.join_url IS NULL
     AND public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'auto_create_on_meeting')::boolean, false) THEN
      INSERT INTO public.zoom_sync_queue (kind, connect_meeting_id, payload, dedup_key)
      VALUES ('create_meeting', NEW.id,
        jsonb_build_object('topic', NEW.title, 'agenda', NEW.body,
          'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at),
        'create:' || NEW.id::text)
      ON CONFLICT (dedup_key) DO UPDATE SET status = 'queued', attempts = 0,
        next_attempt_at = NULL, note = NULL
      WHERE public.zoom_sync_queue.status = 'failed';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.zoom_enqueue_decision() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; v_steering boolean := false;
BEGIN
  -- Bridge E (#4050) owns steering-committee decisions: they exit once through the outbound
  -- framework event steering_decision (dedupe steering_decision:{decision_id}). A decision on
  -- a steering-linked meeting is never also queued here, whatever the merge order: the table
  -- is probed dynamically so this migration works before and after E lands.
  IF to_regclass('public.steering_meeting_links') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.steering_meeting_links '
      || 'WHERE meeting_id = $1 AND status IN (''linked'', ''completed''))'
      INTO v_steering USING NEW.meeting_id;
    IF v_steering THEN RETURN NEW; END IF;
  END IF;
  IF public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'decision_notify')::boolean, false) THEN
      INSERT INTO public.zoom_sync_queue (kind, connect_meeting_id, decision_id, payload, dedup_key)
      VALUES ('decision_link', NEW.meeting_id, NEW.id,
        jsonb_build_object('decision', NEW.body, 'position', NEW.position),
        'decision:' || NEW.id::text)
      ON CONFLICT (dedup_key) DO UPDATE SET status = 'queued', attempts = 0,
        next_attempt_at = NULL, note = NULL
      WHERE public.zoom_sync_queue.status = 'failed';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Activation catches up: meetings scheduled as Zoom before auto-create was enabled are
-- enqueued when the setting is saved enabled, so nothing waits for an unrelated edit.
CREATE OR REPLACE FUNCTION public.zoom_enqueue_existing() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.kind = 'zoom' AND NEW.enabled
     AND COALESCE((NEW.config->>'auto_create_on_meeting')::boolean, false) THEN
    INSERT INTO public.zoom_sync_queue (kind, connect_meeting_id, payload, dedup_key)
    SELECT 'create_meeting', m.id,
      jsonb_build_object('topic', m.title, 'agenda', m.body,
        'starts_at', m.starts_at, 'ends_at', m.ends_at),
      'create:' || m.id::text
      FROM public.connect_meetings m
     WHERE m.provider = 'zoom' AND m.status = 'scheduled' AND m.join_url IS NULL
       AND m.starts_at > now() - interval '1 day'
    ON CONFLICT (dedup_key) DO UPDATE SET status = 'queued', attempts = 0,
      next_attempt_at = NULL, note = NULL
    WHERE public.zoom_sync_queue.status = 'failed';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zoom_enqueue_existing_trg ON public.ext_integration_settings;
CREATE TRIGGER zoom_enqueue_existing_trg AFTER INSERT OR UPDATE OF enabled, config
  ON public.ext_integration_settings FOR EACH ROW EXECUTE FUNCTION public.zoom_enqueue_existing();

DROP TRIGGER IF EXISTS zoom_enqueue_meeting_trg ON public.connect_meetings;
CREATE TRIGGER zoom_enqueue_meeting_trg AFTER INSERT OR UPDATE OF provider, status, join_url
  ON public.connect_meetings FOR EACH ROW EXECUTE FUNCTION public.zoom_enqueue_meeting();
DROP TRIGGER IF EXISTS zoom_enqueue_decision_trg ON public.connect_meeting_decisions;
CREATE TRIGGER zoom_enqueue_decision_trg AFTER INSERT
  ON public.connect_meeting_decisions FOR EACH ROW EXECUTE FUNCTION public.zoom_enqueue_decision();

-- Automatic queue worker registration: seeded ON, so enabling Zoom is the only activation
-- step; an admin can still switch the loop off in Settings > Logs > Scheduler (zoom_sync).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES ('zoom_sync', 'Zoom meeting/decision queue', 'طابور اجتماعات وقرارات Zoom', 'minutes', true)
ON CONFLICT (code) DO UPDATE SET is_active = true, cadence = 'minutes',
  label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar;

-- Data reset: KEEP (integration configuration, meetings, recordings and audit history are records).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('zoom_meetings' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker ||
      '''zoom_meetings'', ''zoom_invites'', ''zoom_artifacts'', ''zoom_attendance'', ''zoom_events'', ''zoom_sync_queue'', ''zoom_decision_links'', ''zoom_oauth_tokens'', ''zoom_oauth_states'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['zoom_require_write_or_job()', 'zoom_meeting_json(zoom_meetings)', 'zoom_meeting_create(jsonb,text)',
      'zoom_meeting_mark(uuid,jsonb)', 'zoom_invite_record(jsonb,text)',
      'zoom_artifact_record(jsonb,text)', 'zoom_attendance_record(jsonb,text)', 'zoom_meetings_json()', 'zoom_queue_claim(integer)',
      'zoom_queue_mark(uuid,text,text)', 'zoom_decision_link(jsonb,text)',
      'zoom_event_inbound(jsonb)', 'zoom_oauth_state_create(text,text)',
      'zoom_oauth_state_consume(text)', 'zoom_token_save(text,text)', 'zoom_token_read()',
      'zoom_oauth_clear(text)',
      'zoom_enqueue_meeting()', 'zoom_enqueue_decision()', 'zoom_enqueue_existing()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_require_write(),
    ext_audit(text, text, text, jsonb, jsonb, text), wf_err(text, jsonb) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION zoom_meeting_create(jsonb, text), zoom_meeting_mark(uuid, jsonb),
      zoom_invite_record(jsonb, text), zoom_artifact_record(jsonb, text),
      zoom_attendance_record(jsonb, text), zoom_meetings_json(),
      zoom_queue_claim(integer), zoom_queue_mark(uuid, text, text),
      zoom_decision_link(jsonb, text), zoom_event_inbound(jsonb),
      zoom_oauth_state_create(text, text), zoom_oauth_state_consume(text),
      zoom_token_save(text, text), zoom_token_read(), zoom_oauth_clear(text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_zoom_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_zoom',
          'tables', jsonb_build_array('zoom_meetings', 'zoom_invites', 'zoom_artifacts', 'zoom_attendance',
            'zoom_events', 'zoom_sync_queue', 'zoom_decision_links', 'zoom_oauth_tokens', 'zoom_oauth_states')),
        'External integration kind zoom (migration 99988).');

