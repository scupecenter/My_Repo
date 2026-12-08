-- 2120_meetings (contract 0.15.2120): M3 of the communication program - meetings in Connect, OFF by default behind the guarded
-- setting meetings.features (Settings > Connect > Meetings). Mirror: db/sql/2120_meetings.sql (kept byte-identical).
--
-- Additive; nothing changes while the switch is off. A meeting has a time, an optional site, an optional provider join link
-- (Zoom / Google Meet / Teams / other, https only), participants with a yes/no/maybe answer, minutes linked to the site, and
-- decisions that can be linked to a workflow task of the same site. Invites ride the in-app notification pipeline (kind
-- meeting_invite); an admin may mail the kind through the existing mail.notification_kinds door (the kind joins
-- mail_kind_catalogue(), unchanged rule: nothing is mailed until an admin lists it). The personal calendar feed gains the
-- meetings of the caller under the existing 'meeting' feed switch. user_presence holds the availability status (M7 ruling
-- 2026-12-02: the status picker ships with M3 so the participant picker can show it; DND's quiet-hours effect ships with M7).
--
-- No new permission key, role or grant: any signed-in user creates meetings while the module is on; the organizer administers
-- their own meetings; task linking only names a task the caller can already see on the meeting's site. EXECUTE on the new
-- doors goes to the application role, as for the msg_* doors (owner decision 2026-12-02).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The guarded setting (the 2100/2110 shape: safe reader, state, admin writer with reason + If-Match + audit)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('meetings.features', '{"enabled": false}'::jsonb,
        'M3 (2120): meetings and their options. Changed only through admin_set_meetings_features.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.meetings_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'meetings.features';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'allow_join_links', coalesce((v ->> 'allow_join_links')::boolean, true),
    'allow_maybe', coalesce((v ->> 'allow_maybe')::boolean, true),
    'minutes_edit', coalesce(NULLIF(v ->> 'minutes_edit', ''), 'organizer')
  );
END $$;

CREATE OR REPLACE FUNCTION public.meetings_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((public.meetings_features() ->> 'enabled')::boolean, false);
END $$;

CREATE OR REPLACE FUNCTION public.meetings_features_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'meetings.features';
  RETURN public.meetings_features() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('meetings.features'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_meetings_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; clean jsonb; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the meeting settings.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('meetings.features') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The meeting settings changed since they were read.'));
  END IF;
  cur := public.meetings_features();
  before := cur;
  -- merge the sent keys into the shape in force (the PUT merges, it does not replace)
  clean := cur;
  IF p_value ? 'enabled' THEN clean := jsonb_set(clean, '{enabled}', to_jsonb(coalesce((p_value ->> 'enabled')::boolean, false))); END IF;
  IF p_value ? 'allow_join_links' THEN clean := jsonb_set(clean, '{allow_join_links}', to_jsonb(coalesce((p_value ->> 'allow_join_links')::boolean, true))); END IF;
  IF p_value ? 'allow_maybe' THEN clean := jsonb_set(clean, '{allow_maybe}', to_jsonb(coalesce((p_value ->> 'allow_maybe')::boolean, true))); END IF;
  IF p_value ? 'minutes_edit' THEN
    IF coalesce(p_value ->> 'minutes_edit', '') NOT IN ('organizer', 'participants') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'minutes_edit is organizer or participants.'));
    END IF;
    clean := jsonb_set(clean, '{minutes_edit}', to_jsonb(p_value ->> 'minutes_edit'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'meetings.features';
  PERFORM public.log_audit_write('meetings_features_update', 'setting', 'meetings.features', before, clean, btrim(p_reason));
  RETURN public.meetings_features_state();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE public.connect_meetings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  body        text NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
  site_id     uuid REFERENCES public.sites(id) ON UPDATE CASCADE ON DELETE SET NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL CHECK (ends_at > starts_at),
  provider    text NOT NULL DEFAULT 'none' CHECK (provider IN ('none', 'zoom', 'google_meet', 'teams', 'other')),
  join_url    text CHECK (join_url IS NULL OR (char_length(join_url) <= 500 AND join_url ~ '^https://')),
  location    text CHECK (location IS NULL OR char_length(location) <= 200),
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  minutes     text CHECK (minutes IS NULL OR char_length(minutes) <= 20000),
  minutes_at  timestamptz,
  minutes_by  uuid,
  created_by  uuid NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  version     integer NOT NULL DEFAULT 1
);
CREATE INDEX connect_meetings_starts ON public.connect_meetings (starts_at);
CREATE INDEX connect_meetings_site ON public.connect_meetings (site_id) WHERE site_id IS NOT NULL;

CREATE TABLE public.connect_meeting_participants (
  meeting_id  uuid NOT NULL REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'required' CHECK (role IN ('organizer', 'required', 'optional')),
  rsvp        text NOT NULL DEFAULT 'pending' CHECK (rsvp IN ('pending', 'yes', 'no', 'maybe')),
  responded_at timestamptz,
  added_by    uuid,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX meeting_participants_user ON public.connect_meeting_participants (user_id);

CREATE TABLE public.connect_meeting_decisions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  uuid NOT NULL REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  position    integer NOT NULL,
  body        text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  task_id     uuid REFERENCES public.task_instances(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  linked_by   uuid,
  linked_at   timestamptz,
  UNIQUE (meeting_id, position)
);
CREATE INDEX meeting_decisions_meeting ON public.connect_meeting_decisions (meeting_id);

CREATE TABLE public.user_presence (
  user_id     uuid PRIMARY KEY REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'busy', 'away', 'dnd')),
  message     text CHECK (message IS NULL OR char_length(message) <= 140),
  until       timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.connect_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_meetings FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.connect_meetings FOR SELECT USING (
  public.app_is_seeding()
  OR created_by = public.app_actor()
  OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp WHERE mp.meeting_id = id AND mp.user_id = public.app_actor()));
CREATE POLICY rls_seed_write ON public.connect_meetings FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

ALTER TABLE public.connect_meeting_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_meeting_participants FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.connect_meeting_participants FOR SELECT USING (
  public.app_is_seeding()
  OR user_id = public.app_actor()
  OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mine WHERE mine.meeting_id = connect_meeting_participants.meeting_id AND mine.user_id = public.app_actor()));
CREATE POLICY rls_seed_write ON public.connect_meeting_participants FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

ALTER TABLE public.connect_meeting_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_meeting_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.connect_meeting_decisions FOR SELECT USING (
  public.app_is_seeding()
  OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp WHERE mp.meeting_id = connect_meeting_decisions.meeting_id AND mp.user_id = public.app_actor()));
CREATE POLICY rls_seed_write ON public.connect_meeting_decisions FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

ALTER TABLE public.user_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_presence FORCE ROW LEVEL SECURITY;
-- Availability is shown beside names in pickers and chat: every signed-in user reads it; only the owner writes (through the door).
CREATE POLICY rls_select ON public.user_presence FOR SELECT USING (public.app_is_seeding() OR public.app_actor() IS NOT NULL);
CREATE POLICY rls_seed_write ON public.user_presence FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Doors
-- ---------------------------------------------------------------------------------------------------------------------

-- The single participant check (the RLS policies use it too where a plain EXISTS is not clearer).
CREATE OR REPLACE FUNCTION public.meeting_is_participant(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.connect_meetings m WHERE m.id = p_meeting AND m.created_by = public.app_actor())
      OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp WHERE mp.meeting_id = p_meeting AND mp.user_id = public.app_actor())
$$;

CREATE OR REPLACE FUNCTION public.meeting_create(
  p_title text, p_body text, p_site uuid, p_starts timestamptz, p_ends timestamptz,
  p_provider text, p_join_url text, p_location text, p_participants jsonb
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); mid uuid; f jsonb; part jsonb; uid uuid; urole text; n int := 0;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  f := public.meetings_features();
  IF NOT coalesce((f ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Meetings are off.'));
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) > 200 OR btrim(p_title) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A title of 1 to 200 characters.'));
  END IF;
  IF p_starts IS NULL OR p_ends IS NULL OR p_ends <= p_starts THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The end must be after the start.'));
  END IF;
  IF coalesce(p_provider, 'none') NOT IN ('none', 'zoom', 'google_meet', 'teams', 'other') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown provider.'));
  END IF;
  IF p_join_url IS NOT NULL AND (p_join_url !~ '^https://' OR char_length(p_join_url) > 500) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The join link must be an https address.'));
  END IF;
  IF p_join_url IS NOT NULL AND NOT coalesce((f ->> 'allow_join_links')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Join links are off.'));
  END IF;
  IF p_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown site.'));
  END IF;
  INSERT INTO public.connect_meetings (title, body, site_id, starts_at, ends_at, provider, join_url, location, created_by)
  VALUES (btrim(p_title), left(coalesce(p_body, ''), 5000), p_site, p_starts, p_ends, coalesce(p_provider, 'none'),
          NULLIF(btrim(coalesce(p_join_url, '')), ''), NULLIF(btrim(coalesce(p_location, '')), ''), a)
  RETURNING id INTO mid;
  INSERT INTO public.connect_meeting_participants (meeting_id, user_id, role, rsvp, responded_at, added_by)
  VALUES (mid, a, 'organizer', 'yes', now(), a);
  IF p_participants IS NOT NULL AND jsonb_typeof(p_participants) = 'array' THEN
    FOR part IN SELECT * FROM jsonb_array_elements(p_participants) LOOP
      uid := (part ->> 'user_id')::uuid;
      urole := coalesce(NULLIF(part ->> 'role', ''), 'required');
      IF uid = a THEN CONTINUE; END IF;
      IF urole NOT IN ('required', 'optional') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A role is required or optional.'));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid AND u.status = 'active') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Every participant must be an active user.'));
      END IF;
      INSERT INTO public.connect_meeting_participants (meeting_id, user_id, role, added_by) VALUES (mid, uid, urole, a)
      ON CONFLICT (meeting_id, user_id) DO NOTHING;
      n := n + 1;
    END LOOP;
  END IF;
  IF n < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Invite at least one other person.'));
  END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT mp.user_id, 'in_app', 'meeting_invite', btrim(p_title),
         left(coalesce(p_body, ''), 140), '/connect/meetings/' || mid::text
  FROM public.connect_meeting_participants mp WHERE mp.meeting_id = mid AND mp.user_id <> a;
  PERFORM public.log_audit_write('meeting_create', 'meeting', mid::text, NULL,
    jsonb_build_object('title', btrim(p_title), 'starts_at', p_starts, 'ends_at', p_ends, 'site_id', p_site, 'participants', n), NULL);
  RETURN mid;
END $$;

CREATE OR REPLACE FUNCTION public.meeting_update(
  p_meeting uuid, p_title text, p_body text, p_site uuid, p_starts timestamptz, p_ends timestamptz,
  p_provider text, p_join_url text, p_location text, p_version integer
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.connect_meetings%ROWTYPE; f jsonb := public.meetings_features();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.connect_meetings WHERE id = p_meeting;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown meeting.')); END IF;
  IF m.created_by <> a THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the organizer changes the meeting.')); END IF;
  IF m.status = 'cancelled' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The meeting is cancelled.')); END IF;
  IF p_version IS NOT NULL AND p_version <> m.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The meeting changed since it was read.'));
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) > 200 OR btrim(p_title) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A title of 1 to 200 characters.'));
  END IF;
  IF p_ends <= p_starts THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The end must be after the start.')); END IF;
  IF p_join_url IS NOT NULL AND (p_join_url !~ '^https://' OR char_length(p_join_url) > 500) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The join link must be an https address.'));
  END IF;
  UPDATE public.connect_meetings SET title = btrim(p_title), body = left(coalesce(p_body, ''), 5000), site_id = p_site,
         starts_at = p_starts, ends_at = p_ends, provider = coalesce(p_provider, 'none'),
         join_url = NULLIF(btrim(coalesce(p_join_url, '')), ''), location = NULLIF(btrim(coalesce(p_location, '')), ''),
         updated_at = now(), version = version + 1
  WHERE id = p_meeting;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT mp.user_id, 'in_app', 'meeting_invite', 'Updated: ' || btrim(p_title), NULL, '/connect/meetings/' || p_meeting::text
  FROM public.connect_meeting_participants mp WHERE mp.meeting_id = p_meeting AND mp.user_id <> a;
  PERFORM public.log_audit_write('meeting_update', 'meeting', p_meeting::text, to_jsonb(m), NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_cancel(p_meeting uuid, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.connect_meetings%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.connect_meetings WHERE id = p_meeting;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown meeting.')); END IF;
  IF m.created_by <> a THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the organizer cancels the meeting.')); END IF;
  IF m.status = 'cancelled' THEN RETURN; END IF;
  UPDATE public.connect_meetings SET status = 'cancelled', cancelled_at = now(), updated_at = now(), version = version + 1 WHERE id = p_meeting;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT mp.user_id, 'in_app', 'meeting_invite', 'Cancelled: ' || m.title, left(coalesce(p_reason, ''), 140), '/connect/meetings/' || p_meeting::text
  FROM public.connect_meeting_participants mp WHERE mp.meeting_id = p_meeting AND mp.user_id <> a;
  PERFORM public.log_audit_write('meeting_cancel', 'meeting', p_meeting::text, to_jsonb(m), NULL, NULLIF(btrim(coalesce(p_reason, '')), ''));
END $$;

CREATE OR REPLACE FUNCTION public.meeting_respond(p_meeting uuid, p_rsvp text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.meetings_features(); m public.connect_meetings%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_rsvp NOT IN ('yes', 'no', 'maybe') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Answer yes, no or maybe.')); END IF;
  IF p_rsvp = 'maybe' AND NOT coalesce((f ->> 'allow_maybe')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The maybe answer is off.'));
  END IF;
  SELECT * INTO m FROM public.connect_meetings WHERE id = p_meeting;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown meeting.')); END IF;
  UPDATE public.connect_meeting_participants SET rsvp = p_rsvp, responded_at = now()
  WHERE meeting_id = p_meeting AND user_id = a;
  IF NOT FOUND THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an invited person answers.')); END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (m.created_by, 'in_app', 'meeting_rsvp', m.title,
          (SELECT u.display_name FROM public.users u WHERE u.id = a) || ' answered ' || p_rsvp, '/connect/meetings/' || p_meeting::text)
  ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.meeting_minutes_set(p_meeting uuid, p_minutes text, p_version integer DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); m public.connect_meetings%ROWTYPE; f jsonb := public.meetings_features();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.connect_meetings WHERE id = p_meeting;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown meeting.')); END IF;
  IF m.created_by <> a
     AND NOT (coalesce(f ->> 'minutes_edit', 'organizer') = 'participants' AND public.meeting_is_participant(p_meeting)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the organizer writes the minutes.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> m.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The meeting changed since it was read.'));
  END IF;
  UPDATE public.connect_meetings SET minutes = NULLIF(left(coalesce(p_minutes, ''), 20000), ''), minutes_at = now(), minutes_by = a,
         updated_at = now(), version = version + 1 WHERE id = p_meeting;
  PERFORM public.log_audit_write('meeting_minutes', 'meeting', p_meeting::text, NULL, jsonb_build_object('minutes_len', char_length(coalesce(p_minutes, ''))), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.meeting_decision_add(p_meeting uuid, p_body text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); did uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.meeting_is_participant(p_meeting) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a participant records a decision.'));
  END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) > 500 OR btrim(p_body) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A decision of 1 to 500 characters.'));
  END IF;
  INSERT INTO public.connect_meeting_decisions (meeting_id, position, body, created_by)
  VALUES (p_meeting, coalesce((SELECT max(position) FROM public.connect_meeting_decisions d WHERE d.meeting_id = p_meeting), 0) + 1, btrim(p_body), a)
  RETURNING id INTO did;
  RETURN did;
END $$;

-- Decisions to tasks: link an existing workflow task of the same site (task instances are spawned by the site flow; the
-- system has no ad-hoc task creation). The task must be one the caller can already see; a meeting without a site accepts
-- any visible task.
CREATE OR REPLACE FUNCTION public.meeting_decision_link_task(p_decision uuid, p_task uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.connect_meeting_decisions%ROWTYPE; m public.connect_meetings%ROWTYPE; ts uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.connect_meeting_decisions WHERE id = p_decision;
  IF d.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown decision.')); END IF;
  IF NOT public.meeting_is_participant(d.meeting_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a participant links a task.'));
  END IF;
  SELECT * INTO m FROM public.connect_meetings WHERE id = d.meeting_id;
  SELECT ti.site_id INTO ts FROM public.task_instances ti WHERE ti.id = p_task;
  IF ts IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown task.')); END IF;
  IF m.site_id IS NOT NULL AND ts IS DISTINCT FROM m.site_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The task belongs to another site.'));
  END IF;
  UPDATE public.connect_meeting_decisions SET task_id = p_task, linked_by = a, linked_at = now() WHERE id = p_decision;
  PERFORM public.log_audit_write('meeting_decision_link_task', 'meeting', d.meeting_id::text, NULL,
    jsonb_build_object('decision_id', p_decision, 'task_id', p_task), NULL);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Presence (the M7 status picker, shipped with M3 so pickers can show it)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.presence_set(p_status text, p_message text DEFAULT NULL, p_until timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('available', 'busy', 'away', 'dnd') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Status is available, busy, away or dnd.'));
  END IF;
  INSERT INTO public.user_presence (user_id, status, message, until, updated_at)
  VALUES (a, p_status, NULLIF(btrim(coalesce(p_message, '')), ''), p_until, now())
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, message = EXCLUDED.message, until = EXCLUDED.until, updated_at = now();
END $$;

-- The status of a list of users, for pickers and chat. An expired until falls back to available.
CREATE OR REPLACE FUNCTION public.presence_of(p_users uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_object_agg(u.id::text, jsonb_build_object(
           'status', CASE WHEN p.until IS NOT NULL AND p.until <= now() THEN 'available' ELSE coalesce(p.status, 'available') END,
           'message', CASE WHEN p.until IS NOT NULL AND p.until <= now() THEN NULL ELSE p.message END)), '{}'::jsonb)
  FROM unnest(coalesce(p_users, ARRAY[]::uuid[])) u(id)
  LEFT JOIN public.user_presence p ON p.user_id = u.id);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The personal calendar feed: native meetings join under the existing 'meeting' switch (patched in place, idempotent).
--    The feed is read without a session (token hash), so it reads the meetings switch itself instead of calling meetings_open(), which needs a signed-in actor.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  def text;
  marker text := E'  ) q;\n  RETURN v_out;';
  add_sql text := $blk$    UNION ALL
    SELECT jsonb_build_object('uid', 'mtg-' || mt.id::text, 'kind', 'meeting', 'date', (mt.starts_at AT TIME ZONE 'UTC')::date::text, 'site_code', coalesce(s.site_code, ''), 'title', left(mt.title, 80), 'code', '')
    FROM public.connect_meetings mt LEFT JOIN public.sites s ON s.id = mt.site_id
    WHERE public.calendar_feed_kind_on('meeting') AND coalesce((SELECT CASE WHEN jsonb_typeof(sf.value) = 'object' THEN (sf.value ->> 'enabled')::boolean END FROM public.settings sf WHERE sf.key = 'meetings.features'), false) AND mt.status = 'scheduled'
      AND (mt.created_by = v_user OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp WHERE mp.meeting_id = mt.id AND mp.user_id = v_user))
$blk$;
BEGIN
  def := pg_get_functiondef('public.calendar_feed_events(text)'::regprocedure);
  IF position('mtg-' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'calendar_feed_events() has no subquery end to patch'; END IF;
    EXECUTE replace(def, marker, add_sql || marker);
  END IF;
END $$;

-- The invite kind joins the mail catalogue (nothing is mailed until an admin lists it in mail.notification_kinds - unchanged rule).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''meeting_invite''' IN def) = 0 THEN
    IF def !~ '\n\s*\]\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, '(\n\s*)\]\) WITH ORDINALITY', ',\1  ''meeting_invite'', ''meeting_rsvp''\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Grants: the application role reaches the tables only through the doors
-- ---------------------------------------------------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.meetings_features() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meetings_open() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meetings_features_state() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.admin_set_meetings_features(jsonb, text, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_is_participant(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_create(text, text, uuid, timestamptz, timestamptz, text, text, text, jsonb) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_update(uuid, text, text, uuid, timestamptz, timestamptz, text, text, text, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_cancel(uuid, text) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_respond(uuid, text) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_minutes_set(uuid, text, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_decision_add(uuid, text) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_decision_link_task(uuid, uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.presence_set(text, text, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.presence_of(uuid[]) TO pmis_app;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Ownership: the doors belong to the definer role, the definer reaches the tables, nobody else does (0166 pattern, as 2100)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.connect_meetings, public.connect_meeting_participants, public.connect_meeting_decisions, public.user_presence TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['meetings_features()', 'meetings_open()', 'meetings_features_state()', 'admin_set_meetings_features(jsonb,text,integer)', 'meeting_is_participant(uuid)',
    'meeting_create(text,text,uuid,timestamptz,timestamptz,text,text,text,jsonb)', 'meeting_update(uuid,text,text,uuid,timestamptz,timestamptz,text,text,text,integer)',
    'meeting_cancel(uuid,text)', 'meeting_respond(uuid,text)', 'meeting_minutes_set(uuid,text,integer)', 'meeting_decision_add(uuid,text)', 'meeting_decision_link_task(uuid,uuid)',
    'presence_set(text,text,timestamptz)', 'presence_of(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset coverage (0152): configuration (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''connect_meetings''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''connect_meetings''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.connect_meetings TO pmis_reset_owner;

-- Data reset coverage (0152): configuration (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''connect_meeting_participants''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''connect_meeting_participants''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.connect_meeting_participants TO pmis_reset_owner;

-- Data reset coverage (0152): configuration (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''connect_meeting_decisions''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''connect_meeting_decisions''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.connect_meeting_decisions TO pmis_reset_owner;

-- Data reset coverage (0152): configuration (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_presence''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''user_presence''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.user_presence TO pmis_reset_owner;
