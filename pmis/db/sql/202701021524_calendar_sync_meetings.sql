-- 202701021524_calendar_sync_meetings: calendar sync completion (meetings, invitees, reminder, connection test doors, triggers).
-- Mirror: db/sql/202701021524_calendar_sync_meetings.sql (kept identical to prisma/migrations/202701021524_calendar_sync_meetings/migration.sql).
-- Builds on 1620 (Google/Outlook two-way sync, OFF by default). The admin only enters the provider client id/secret
-- (encrypted, write only) and turns the switch on; everything below then works with no other data.
--   * Settings calendar.sync gains meetings (true), invitees (true), reminder_minutes (15; -1 = none).
--   * Connect meetings the person organizes or attends are copied as timed events; the organizer copy carries the
--     invitees (participant e-mails) and the provider invite is sent when invitees is on. Reminder on every copy.
--   * calendar_sync_links gains entity_type/entity_id (task or meeting); UNIQUE (account, entity) is the dedup guard.
--   * Pulled events keep starts_at/ends_at/location/organizer/attendee count for the overlay.
--   * Triggers on connect_meetings / connect_meeting_participants / task_instances mark the affected accounts due
--     at once (no waiting for the poll) while the sync is on; they never write outside calendar_sync_accounts.
--   * calendar_sync_app_get_any / calendar_sync_my_account are the connection-test doors (admin / own account only).
--   * The calendar.sync key is declared in the central settings registry (9639) with its complete default.
-- Conflict policy unchanged: the workspace wins; a provider-side edit of a copy is overwritten, an outside event
-- never writes a task or a meeting, and the invite copy of a workspace meeting is not shown twice.
SELECT set_config('app.region_ids', '*', true);

-- Links: one row per copied entity (task or meeting).
ALTER TABLE public.calendar_sync_links ADD COLUMN IF NOT EXISTS entity_type text NOT NULL DEFAULT 'task';
ALTER TABLE public.calendar_sync_links ADD COLUMN IF NOT EXISTS entity_id uuid;
UPDATE public.calendar_sync_links SET entity_id = task_id WHERE entity_id IS NULL;
ALTER TABLE public.calendar_sync_links ALTER COLUMN entity_id SET NOT NULL;
ALTER TABLE public.calendar_sync_links ALTER COLUMN task_id DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_sync_links_entity_check') THEN
    ALTER TABLE public.calendar_sync_links ADD CONSTRAINT calendar_sync_links_entity_check CHECK (entity_type IN ('task', 'meeting'));
  END IF;
END $$;
ALTER TABLE public.calendar_sync_links DROP CONSTRAINT IF EXISTS calendar_sync_links_pkey;
ALTER TABLE public.calendar_sync_links ADD PRIMARY KEY (account_id, entity_type, entity_id);
CREATE UNIQUE INDEX IF NOT EXISTS calendar_sync_links_external_uq
  ON public.calendar_sync_links (account_id, external_id) WHERE removed_at IS NULL;

-- Pulled events: timed detail for the overlay.
ALTER TABLE public.calendar_external_events ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE public.calendar_external_events ADD COLUMN IF NOT EXISTS ends_at timestamptz;
ALTER TABLE public.calendar_external_events ADD COLUMN IF NOT EXISTS location text CHECK (location IS NULL OR char_length(location) <= 300);
ALTER TABLE public.calendar_external_events ADD COLUMN IF NOT EXISTS organizer text CHECK (organizer IS NULL OR char_length(organizer) <= 300);
ALTER TABLE public.calendar_external_events ADD COLUMN IF NOT EXISTS attendees integer NOT NULL DEFAULT 0 CHECK (attendees >= 0);

-- Settings: complete defaults, admin door with the new fields.
CREATE OR REPLACE FUNCTION calendar_sync_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled": false, "poll_minutes": 15, "push": true, "pull": true, "pull_days": 60, "meetings": true, "invitees": true, "reminder_minutes": 15}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'calendar.sync'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION calendar_sync_state_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; c jsonb := public.calendar_sync_cfg();
BEGIN
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'calendar.sync';
  RETURN jsonb_build_object(
    'enabled', (c ->> 'enabled') = 'true',
    'locked', public.security_lock_active('disable_export'),
    'poll_minutes', (c ->> 'poll_minutes')::int, 'push', (c ->> 'push') = 'true', 'pull', (c ->> 'pull') = 'true', 'pull_days', (c ->> 'pull_days')::int,
    'meetings', (c ->> 'meetings') = 'true', 'invitees', (c ->> 'invitees') = 'true', 'reminder_minutes', (c ->> 'reminder_minutes')::int,
    'conflict_policy', 'workspace_wins',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'apps', jsonb_build_array(
      jsonb_build_object('provider', 'google', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'google'),
        'client_id', (SELECT client_id FROM public.calendar_sync_apps WHERE provider = 'google')),
      jsonb_build_object('provider', 'microsoft', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'microsoft'),
        'client_id', (SELECT client_id FROM public.calendar_sync_apps WHERE provider = 'microsoft'))));
END $$;

DROP FUNCTION IF EXISTS admin_set_calendar_sync(boolean, integer, boolean, boolean, integer, text, integer);
CREATE OR REPLACE FUNCTION admin_set_calendar_sync(p_enabled boolean, p_poll_minutes integer, p_push boolean, p_pull boolean, p_pull_days integer,
  p_meetings boolean, p_invitees boolean, p_reminder_minutes integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL OR p_push IS NULL OR p_pull IS NULL OR p_meetings IS NULL OR p_invitees IS NULL
     OR p_poll_minutes IS NULL OR p_poll_minutes NOT BETWEEN 5 AND 1440 OR p_pull_days IS NULL OR p_pull_days NOT BETWEEN 1 AND 365
     OR p_reminder_minutes IS NULL OR p_reminder_minutes NOT BETWEEN -1 AND 10080 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/poll_minutes', 'out_of_range', 'Poll 5 to 1440 minutes, pull 1 to 365 days, reminder -1 (none) to 10080 minutes.'))));
  END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM public.calendar_sync_apps) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/apps', 'required', 'Set the Google or Microsoft client id and client secret before turning calendar sync on.'))));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('calendar.sync', '{"enabled": false, "poll_minutes": 15, "push": true, "pull": true, "pull_days": 60, "meetings": true, "invitees": true, "reminder_minutes": 15}'::jsonb, 'Two-way calendar sync (1620, 9944).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'calendar.sync' FOR UPDATE;
  cur := public.calendar_sync_state_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.calendar_sync_cfg();
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'poll_minutes', p_poll_minutes, 'push', p_push, 'pull', p_pull,
         'pull_days', p_pull_days, 'meetings', p_meetings, 'invitees', p_invitees, 'reminder_minutes', p_reminder_minutes),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'calendar.sync';
  after := public.calendar_sync_cfg();
  PERFORM public.log_audit_write('calendar_sync_update', 'setting', 'calendar.sync', before, after, btrim(p_reason));
  -- Turning it on (or changing what is copied) makes every connected account due at once.
  IF p_enabled THEN
    UPDATE public.calendar_sync_accounts SET last_attempt_at = NULL WHERE status = 'active';
  END IF;
  RETURN public.calendar_sync_state_json();
END $$;

-- Clear (rotate by setting again, or remove) a provider client. Connected accounts stop syncing until it is set again.
CREATE OR REPLACE FUNCTION admin_clear_calendar_sync_app(p_provider text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS 109657
DECLARE v_n integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('google', 'microsoft') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/provider', 'invalid', 'google or microsoft.'))));
  END IF;
  DELETE FROM public.calendar_sync_apps WHERE provider = p_provider;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    PERFORM public.log_audit_write('calendar_sync_app_clear', 'calendar_sync_app', p_provider, jsonb_build_object('configured', true), jsonb_build_object('configured', false), btrim(p_reason));
  END IF;
  RETURN public.calendar_sync_state_json();
END 109657;

-- A connection test result is recorded (provider, ok, short code only; never a secret or token).
CREATE OR REPLACE FUNCTION calendar_sync_test_record(p_provider text, p_ok boolean, p_code text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS 109657
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.log_audit_write('calendar_sync_test', 'calendar_sync_app', p_provider, NULL,
    jsonb_build_object('ok', p_ok, 'code', left(coalesce(p_code, ''), 60)), 'Calendar sync connection test.');
END 109657;

-- Connection-test doors. The admin test reads the client even while the switch is off (that is its point);
-- the secret still comes back encrypted and only to an admin.settings holder.
CREATE OR REPLACE FUNCTION calendar_sync_app_get_any(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.calendar_sync_apps;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO r FROM public.calendar_sync_apps WHERE provider = p_provider;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('client_id', r.client_id, 'client_secret_enc', r.client_secret_enc);
END $$;

-- My own connected account with everything one sync needs (test / sync now). Own row only, switch on only.
CREATE OR REPLACE FUNCTION calendar_sync_my_account(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); c jsonb := public.calendar_sync_cfg(); r record;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.calendar_sync_enabled_now() THEN RETURN NULL; END IF;
  SELECT a.id, a.user_id, a.provider, a.refresh_token_enc, a.calendar_ext_id, p.client_id, p.client_secret_enc INTO r
    FROM public.calendar_sync_accounts a JOIN public.calendar_sync_apps p ON p.provider = a.provider
   WHERE a.user_id = v_actor AND a.provider = p_provider AND a.status = 'active' AND a.refresh_token_enc IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('account_id', r.id, 'user_id', r.user_id, 'provider', r.provider, 'refresh_enc', r.refresh_token_enc,
    'calendar_ext_id', r.calendar_ext_id, 'client_id', r.client_id, 'client_secret_enc', r.client_secret_enc,
    'push', (c ->> 'push') = 'true', 'pull', (c ->> 'pull') = 'true', 'pull_days', (c ->> 'pull_days')::int,
    'meetings', (c ->> 'meetings') = 'true', 'invitees', (c ->> 'invitees') = 'true', 'reminder_minutes', (c ->> 'reminder_minutes')::int);
END $$;

-- The overlay now carries the timed detail.
CREATE OR REPLACE FUNCTION calendar_sync_my_events(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.calendar_sync_enabled_now() THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.external_id, 'title', e.title, 'starts_on', e.starts_on, 'ends_on', e.ends_on,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'location', e.location, 'organizer', e.organizer, 'attendees', e.attendees, 'provider', a.provider)
      ORDER BY e.starts_on, e.external_id)
    FROM public.calendar_external_events e JOIN public.calendar_sync_accounts a ON a.id = e.account_id
   WHERE e.user_id = v_actor AND e.gone_at IS NULL AND a.status = 'active'
     AND e.ends_on >= coalesce(p_from, current_date - 31) AND e.starts_on <= coalesce(p_to, current_date + 62)), '[]'::jsonb);
END $$;

-- Worker doors: claim carries the meeting settings; work carries tasks and meetings; apply is entity based.
DROP FUNCTION IF EXISTS calendar_sync_claim(integer);
CREATE OR REPLACE FUNCTION calendar_sync_claim(p_limit integer)
RETURNS TABLE (o_account_id uuid, o_user_id uuid, o_provider text, o_refresh_enc text, o_calendar_ext_id text, o_client_id text, o_client_secret_enc text,
  o_push boolean, o_pull boolean, o_pull_days integer, o_meetings boolean, o_invitees boolean, o_reminder_minutes integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.calendar_sync_cfg(); v_poll int;
BEGIN
  PERFORM public.calendar_sync_job_only();
  IF NOT public.calendar_sync_enabled_now() THEN RETURN; END IF;
  v_poll := (c ->> 'poll_minutes')::int;
  RETURN QUERY
  WITH due AS (
    SELECT a.id FROM public.calendar_sync_accounts a
      JOIN public.users u ON u.id = a.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL AND u.status::text = 'active'
      JOIN public.calendar_sync_apps p ON p.provider = a.provider
     WHERE a.status = 'active' AND a.refresh_token_enc IS NOT NULL
       AND coalesce(a.last_attempt_at, '-infinity'::timestamptz) <= now() - make_interval(mins => v_poll)
     ORDER BY coalesce(a.last_attempt_at, '-infinity'::timestamptz) LIMIT least(greatest(coalesce(p_limit, 5), 1), 20) FOR UPDATE OF a SKIP LOCKED)
  UPDATE public.calendar_sync_accounts a SET last_attempt_at = now()
    FROM due, public.calendar_sync_apps p
   WHERE a.id = due.id AND p.provider = a.provider
  RETURNING a.id, a.user_id, a.provider, a.refresh_token_enc, a.calendar_ext_id, p.client_id, p.client_secret_enc,
            (c ->> 'push') = 'true', (c ->> 'pull') = 'true', (c ->> 'pull_days')::int,
            (c ->> 'meetings') = 'true', (c ->> 'invitees') = 'true', (c ->> 'reminder_minutes')::int;
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_work(p_account uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; c jsonb := public.calendar_sync_cfg();
BEGIN
  PERFORM public.calendar_sync_job_only();
  SELECT user_id INTO v_user FROM public.calendar_sync_accounts WHERE id = p_account AND status = 'active';
  IF v_user IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'tasks', coalesce((SELECT jsonb_agg(q) FROM (
        SELECT x.id AS task_id, x.planned_date::text AS date, left(s.site_code || ' ' || td.name_en, 200) AS title,
               md5(x.planned_date::text || '|' || s.site_code || ' ' || td.name_en) AS hash
          FROM public.task_instances x
          JOIN public.sites s ON s.id = x.site_id
          JOIN public.task_definitions td ON td.id = x.task_def_id
         WHERE x.ball_in_court_user_id = v_user AND x.planned_date IS NOT NULL AND x.state::text IN ('open', 'entry', 'in_review', 'in_approval')
         ORDER BY x.planned_date, x.id LIMIT 500) q), '[]'::jsonb),
    'meetings', coalesce((SELECT jsonb_agg(q) FROM (
        SELECT m.id AS meeting_id, left(m.title, 200) AS title,
               to_char(m.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS starts_at,
               to_char(m.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ends_at,
               left(coalesce(m.body, '') || CASE WHEN m.join_url IS NOT NULL THEN E'\n' || m.join_url ELSE '' END, 2000) AS description,
               m.location,
               md5(m.title || '|' || m.starts_at::text || '|' || m.ends_at::text || '|' || coalesce(m.location, '') || '|' ||
                   coalesce(m.join_url, '') || '|' || (c ->> 'reminder_minutes') || '|' ||
                   coalesce((SELECT string_agg(u.email || ':' || mp.role, ',' ORDER BY u.email)
                               FROM public.connect_meeting_participants mp JOIN public.users u ON u.id = mp.user_id
                              WHERE mp.meeting_id = m.id AND u.email IS NOT NULL), '')) AS hash,
               (m.created_by = v_user) AS organizer,
               coalesce((SELECT jsonb_agg(jsonb_build_object('email', u.email, 'name', u.display_name, 'optional', mp.role = 'optional') ORDER BY u.email)
                           FROM public.connect_meeting_participants mp JOIN public.users u ON u.id = mp.user_id
                          WHERE mp.meeting_id = m.id AND mp.user_id <> v_user AND u.email IS NOT NULL AND u.status::text = 'active'), '[]'::jsonb) AS attendees
          FROM public.connect_meetings m
         WHERE m.status = 'scheduled' AND m.ends_at >= now() - interval '1 day'
           -- One event, one owner: a Teams meeting with a join link already lives in the organizer's
           -- Microsoft calendar (Teams integration); copying it here would make a second event.
           -- It still arrives by pull. Every other meeting is copied by calendar sync alone.
           AND NOT (m.provider = 'teams' AND m.join_url IS NOT NULL)
           AND m.starts_at <= now() + make_interval(days => (c ->> 'pull_days')::int)
           AND (m.created_by = v_user OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp
                                                  WHERE mp.meeting_id = m.id AND mp.user_id = v_user))
         ORDER BY m.starts_at, m.id LIMIT 500) q), '[]'::jsonb),
    'links', coalesce((SELECT jsonb_agg(jsonb_build_object('entity_type', l.entity_type, 'entity_id', l.entity_id, 'external_id', l.external_id, 'hash', l.content_hash))
        FROM public.calendar_sync_links l WHERE l.account_id = p_account AND l.removed_at IS NULL), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_apply(p_account uuid, p_calendar text, p_pushed jsonb, p_removed jsonb, p_events jsonb, p_pulled boolean,
  p_status text, p_error text, p_refresh_enc text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_user uuid; x jsonb; v_ids text[] := ARRAY[]::text[];
BEGIN
  PERFORM public.calendar_sync_job_only();
  SELECT user_id INTO v_user FROM public.calendar_sync_accounts WHERE id = p_account;
  IF v_user IS NULL THEN RETURN; END IF;
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_pushed, '[]'::jsonb)) LOOP
    INSERT INTO public.calendar_sync_links (account_id, task_id, entity_type, entity_id, external_id, content_hash, removed_at, updated_at)
    VALUES (p_account, CASE WHEN x ->> 'entity_type' = 'task' THEN (x ->> 'entity_id')::uuid END,
            x ->> 'entity_type', (x ->> 'entity_id')::uuid, x ->> 'external_id', x ->> 'hash', NULL, now())
    ON CONFLICT (account_id, entity_type, entity_id) DO UPDATE SET external_id = EXCLUDED.external_id, content_hash = EXCLUDED.content_hash, removed_at = NULL, updated_at = now();
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_removed, '[]'::jsonb)) LOOP
    UPDATE public.calendar_sync_links SET removed_at = now(), updated_at = now()
     WHERE account_id = p_account AND removed_at IS NULL AND entity_type = x ->> 'entity_type' AND entity_id = (x ->> 'entity_id')::uuid;
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) LOOP
    v_ids := v_ids || (x ->> 'external_id');
    INSERT INTO public.calendar_external_events (account_id, user_id, external_id, title, starts_on, ends_on, starts_at, ends_at, location, organizer, attendees, seen_at, gone_at)
    VALUES (p_account, v_user, x ->> 'external_id', left(coalesce(x ->> 'title', ''), 300), (x ->> 'starts_on')::date, (x ->> 'ends_on')::date,
            NULLIF(x ->> 'starts_at', '')::timestamptz, NULLIF(x ->> 'ends_at', '')::timestamptz,
            left(NULLIF(x ->> 'location', ''), 300), left(NULLIF(x ->> 'organizer', ''), 300),
            greatest(coalesce((x ->> 'attendees')::int, 0), 0), now(), NULL)
    ON CONFLICT (account_id, external_id) DO UPDATE SET title = EXCLUDED.title, starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on,
      starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, location = EXCLUDED.location, organizer = EXCLUDED.organizer,
      attendees = EXCLUDED.attendees, seen_at = now(), gone_at = NULL;
  END LOOP;
  IF p_pulled THEN
    UPDATE public.calendar_external_events SET gone_at = now() WHERE account_id = p_account AND gone_at IS NULL AND NOT (external_id = ANY (v_ids));
  END IF;
  UPDATE public.calendar_sync_accounts SET
      calendar_ext_id = coalesce(p_calendar, calendar_ext_id),
      refresh_token_enc = CASE WHEN status = 'active' THEN coalesce(p_refresh_enc, refresh_token_enc) ELSE refresh_token_enc END,
      status = CASE WHEN status = 'active' AND p_status = 'needs_reconnect' THEN 'needs_reconnect' ELSE status END,
      last_sync_at = CASE WHEN p_error IS NULL THEN now() ELSE last_sync_at END,
      last_error = left(p_error, 300)
   WHERE id = p_account;
END $$;

-- Triggers: a meeting or task change makes the affected connected accounts due at once.
CREATE OR REPLACE FUNCTION calendar_sync_mark_due(p_users uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.calendar_sync_enabled_now() THEN RETURN; END IF;
  UPDATE public.calendar_sync_accounts SET last_attempt_at = NULL
   WHERE status = 'active' AND user_id = ANY (p_users);
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_meeting_touch() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_meeting uuid := coalesce(NEW.id, OLD.id); v_users uuid[];
BEGIN
  SELECT array_agg(DISTINCT uid) INTO v_users FROM (
    SELECT created_by AS uid FROM public.connect_meetings WHERE id = v_meeting
    UNION SELECT user_id FROM public.connect_meeting_participants WHERE meeting_id = v_meeting) q;
  PERFORM public.calendar_sync_mark_due(coalesce(v_users, ARRAY[]::uuid[]));
  RETURN coalesce(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_participant_touch() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_meeting uuid := coalesce(NEW.meeting_id, OLD.meeting_id); v_users uuid[];
BEGIN
  SELECT array_agg(DISTINCT uid) INTO v_users FROM (
    SELECT created_by AS uid FROM public.connect_meetings WHERE id = v_meeting
    UNION SELECT user_id FROM public.connect_meeting_participants WHERE meeting_id = v_meeting
    UNION SELECT coalesce(NEW.user_id, OLD.user_id)) q;
  PERFORM public.calendar_sync_mark_due(coalesce(v_users, ARRAY[]::uuid[]));
  RETURN coalesce(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_task_touch() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calendar_sync_mark_due(ARRAY[OLD.ball_in_court_user_id, NEW.ball_in_court_user_id]);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS calendar_sync_meeting_touch ON public.connect_meetings;
CREATE TRIGGER calendar_sync_meeting_touch AFTER INSERT OR UPDATE OR DELETE ON public.connect_meetings
  FOR EACH ROW EXECUTE FUNCTION public.calendar_sync_meeting_touch();
DROP TRIGGER IF EXISTS calendar_sync_participant_touch ON public.connect_meeting_participants;
CREATE TRIGGER calendar_sync_participant_touch AFTER INSERT OR UPDATE OR DELETE ON public.connect_meeting_participants
  FOR EACH ROW EXECUTE FUNCTION public.calendar_sync_participant_touch();
DROP TRIGGER IF EXISTS calendar_sync_task_touch ON public.task_instances;
CREATE TRIGGER calendar_sync_task_touch AFTER UPDATE OF planned_date, ball_in_court_user_id, state ON public.task_instances
  FOR EACH ROW EXECUTE FUNCTION public.calendar_sync_task_touch();

-- Settings registry declaration (9639): complete default, owner door, screen, editor, audit policy, consumers.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('calendar.sync', 'calendar', 'object',
   '{"enabled":false,"poll_minutes":15,"push":true,"pull":true,"pull_days":60,"meetings":true,"invitees":true,"reminder_minutes":15}'::jsonb,
   'admin_set_calendar_sync', '/settings/calendar',
   'Two-way calendar sync with Google and Outlook (migrations 1620 and 9944): switch, poll, task push, event pull, meetings, invitees and reminder; off until an admin enters the provider client and turns it on. Changed only through admin_set_calendar_sync.',
   'calendar sync completion (9944)', now(), ARRAY['global'],
   '{"required_keys":["enabled","poll_minutes","push","pull","pull_days","meetings","invitees","reminder_minutes"]}'::jsonb,
   '{"control":"json","section":"calendar","label_en":"Calendar sync (Google and Outlook)","label_ar":"مزامنة التقويم (Google وOutlook)","order":1}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/calendar","en":"Calendar: calendar sync","ar":"التقويم: مزامنة التقويم"},{"surface":"web","route":"/profile","en":"Profile: sync my calendar","ar":"الملف الشخصي: مزامنة تقويمي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_sync_cfg()', 'calendar_sync_state_json()',
      'admin_set_calendar_sync(boolean,integer,boolean,boolean,integer,boolean,boolean,integer,text,integer)',
      'admin_clear_calendar_sync_app(text,text)', 'calendar_sync_test_record(text,boolean,text)',
      'calendar_sync_app_get_any(text)', 'calendar_sync_my_account(text)', 'calendar_sync_my_events(date,date)',
      'calendar_sync_claim(integer)', 'calendar_sync_work(uuid)',
      'calendar_sync_apply(uuid,text,jsonb,jsonb,jsonb,boolean,text,text,text)',
      'calendar_sync_mark_due(uuid[])', 'calendar_sync_meeting_touch()', 'calendar_sync_participant_touch()', 'calendar_sync_task_touch()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_calendar_sync(boolean, integer, boolean, boolean, integer, boolean, boolean, integer, text, integer),
      admin_clear_calendar_sync_app(text, text), calendar_sync_test_record(text, boolean, text),
      calendar_sync_app_get_any(text), calendar_sync_my_account(text), calendar_sync_my_events(date, date),
      calendar_sync_claim(integer), calendar_sync_work(uuid),
      calendar_sync_apply(uuid, text, jsonb, jsonb, jsonb, boolean, text, text, text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_meetings_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'calendar.sync', 'meetings', true, 'invitees', true, 'reminder_minutes', 15, 'triggers', 3),
        'Calendar sync completion (migration 9944): meetings, invitees, reminder, connection test, triggers. Off by default.');
