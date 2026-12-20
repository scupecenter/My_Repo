-- 99989_google_meet: Google Meet as an external integration kind (off by default, admin-activated).
-- Mirror: db/sql/99989_google_meet.sql (kept identical to prisma/migrations/99989_google_meet/migration.sql).
--
-- WHAT THIS CHANGES. Google Meet joins the external integrations as kind 'google_meet' so a System
-- Admin only enters data and activates: client_id/calendar_id/organizer_email/timezone/send_updates
-- in config, the sealed secret envelope {"client_secret","refresh_token"} (never returned), a
-- recorded connection test, and real meeting creation through Google Calendar API
-- conferenceData.createRequest (hangoutsMeet) -- never a manual join link. A created meeting writes
-- provider='google_meet' and the Meet join_url back onto the Connect meeting; a provider failure is
-- recorded failed with its reason and no join_url. Tables: google_meet_meeting_links (one per
-- Connect meeting, idempotent), google_meet_connection_tests. Both guarded, RLS definer-only,
-- data-reset KEEP. Additive and safe to repeat, in any order with the other kind migrations: the
-- settings-kind CHECK is rebuilt additively and ext_settings_json()/ext_setting_save() are patched
-- from pg_get_functiondef(), so no kind added by another migration is ever dropped.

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
  IF NOT ('google_meet' = ANY(kinds)) THEN kinds := array_append(kinds, 'google_meet'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''google_meet''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''google_meet'', 21)');
  END IF;
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''google_meet''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''google_meet'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.google_meet_meeting_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id       uuid NOT NULL UNIQUE REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued', 'creating', 'created', 'failed', 'cancelled')),
  google_event_id  text,
  meet_code        text,
  join_url         text CHECK (join_url IS NULL OR join_url ~ '^https://meet\.google\.com/'),
  organizer_email  text,
  error            text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS google_meet_meeting_links_status_idx ON public.google_meet_meeting_links (status, created_at);

CREATE TABLE IF NOT EXISTS public.google_meet_connection_tests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ok         boolean NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS google_meet_connection_tests_created_idx ON public.google_meet_connection_tests (created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['google_meet_meeting_links', 'google_meet_connection_tests'] LOOP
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

ALTER TABLE public.google_meet_meeting_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_meeting_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_connection_tests FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.google_meet_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT s.config FROM public.ext_integration_settings s WHERE s.kind = 'google_meet'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.google_meet_meeting_link_json(p public.google_meet_meeting_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'meeting_id', p.meeting_id, 'status', p.status,
    'google_event_id', p.google_event_id, 'meet_code', p.meet_code, 'join_url', p.join_url,
    'organizer_email', p.organizer_email, 'error', p.error,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.google_meet_meeting_actor_ok(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.connect_meetings m
                  WHERE m.id = p_meeting AND m.created_by = public.app_actor())
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")
$$;

CREATE OR REPLACE FUNCTION public.google_meet_meeting_begin(p_meeting uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.connect_meetings%ROWTYPE; link public.google_meet_meeting_links%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('google_meet');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO m FROM public.connect_meetings WHERE id = p_meeting;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.google_meet_meeting_actor_ok(p_meeting) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.google_meet_meeting_links (meeting_id, status, organizer_email)
  VALUES (p_meeting, 'creating', NULLIF(public.google_meet_config() ->> 'organizer_email', ''))
  ON CONFLICT (meeting_id) DO UPDATE SET
    status = CASE WHEN public.google_meet_meeting_links.status = 'created' THEN public.google_meet_meeting_links.status ELSE 'creating' END,
    organizer_email = COALESCE(NULLIF(public.google_meet_config() ->> 'organizer_email', ''), public.google_meet_meeting_links.organizer_email),
    updated_at = now()
  RETURNING * INTO link;
  RETURN jsonb_build_object('link', public.google_meet_meeting_link_json(link),
    'meeting', jsonb_build_object('id', m.id, 'title', m.title, 'body', m.body, 'starts_at', m.starts_at,
      'ends_at', m.ends_at, 'location', m.location, 'status', m.status, 'provider', m.provider, 'join_url', m.join_url),
    'participants', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'user_id', mp.user_id, 'name', u.display_name, 'email', u.email, 'role', mp.role) ORDER BY mp.role = 'organizer' DESC, u.display_name)
      FROM public.connect_meeting_participants mp JOIN public.users u ON u.id = mp.user_id
      WHERE mp.meeting_id = p_meeting), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.google_meet_meeting_mark(p_meeting uuid, p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.google_meet_meeting_links%ROWTYPE; v_status text := COALESCE(p_json ->> 'status', '');
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.google_meet_meeting_actor_ok(p_meeting) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF v_status NOT IN ('created', 'failed', 'cancelled') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.google_meet_meeting_links SET
    status = v_status,
    google_event_id = COALESCE(NULLIF(p_json ->> 'google_event_id', ''), google_event_id),
    meet_code = COALESCE(NULLIF(p_json ->> 'meet_code', ''), meet_code),
    join_url = CASE WHEN v_status = 'created' THEN NULLIF(p_json ->> 'join_url', '') ELSE join_url END,
    error = NULLIF(left(COALESCE(p_json ->> 'error', ''), 1000), ''),
    payload = COALESCE(p_json -> 'payload', payload),
    updated_at = now()
  WHERE meeting_id = p_meeting RETURNING * INTO link;
  IF link.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_status = 'created' AND link.join_url IS NOT NULL THEN
    UPDATE public.connect_meetings SET provider = 'google_meet', join_url = link.join_url, updated_at = now()
     WHERE id = p_meeting AND status = 'scheduled';
  END IF;
  PERFORM public.ext_audit('google_meet_meeting_mark', 'google_meet_meeting_link', link.id::text, NULL,
    jsonb_build_object('meeting_id', p_meeting, 'status', v_status, 'error', link.error), btrim(p_reason));
  RETURN public.google_meet_meeting_link_json(link);
END $$;

CREATE OR REPLACE FUNCTION public.google_meet_meeting_get(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.google_meet_meeting_links%ROWTYPE;
BEGIN
  IF NOT (public.meeting_is_participant(p_meeting)
       OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  SELECT * INTO link FROM public.google_meet_meeting_links WHERE meeting_id = p_meeting;
  IF link.id IS NULL THEN RETURN jsonb_build_object('exists', false, 'meeting_id', p_meeting); END IF;
  RETURN jsonb_build_object('exists', true) || public.google_meet_meeting_link_json(link);
END $$;

CREATE OR REPLACE FUNCTION public.google_meet_connection_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.google_meet_connection_tests%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.google_meet_connection_tests (ok, detail, created_by)
  VALUES (COALESCE((p_json ->> 'ok')::boolean, false), COALESCE(p_json -> 'detail', '{}'::jsonb), public.app_actor())
  RETURNING * INTO row;
  PERFORM public.ext_audit('google_meet_connection_test', 'google_meet_connection_test', row.id::text, NULL,
    jsonb_build_object('ok', row.ok), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'ok', row.ok, 'detail', row.detail, 'created_at', row.created_at);
END $$;

DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('google_meet_meeting_links' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''google_meet_meeting_links'', ''google_meet_connection_tests'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['google_meet_config()', 'google_meet_meeting_link_json(google_meet_meeting_links)',
      'google_meet_meeting_actor_ok(uuid)', 'google_meet_meeting_begin(uuid,text)',
      'google_meet_meeting_mark(uuid,jsonb,text)', 'google_meet_meeting_get(uuid)',
      'google_meet_connection_record(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION google_meet_meeting_begin(uuid, text),
      google_meet_meeting_mark(uuid, jsonb, text), google_meet_meeting_get(uuid),
      google_meet_connection_record(jsonb, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('google_meet_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'google_meet',
          'tables', jsonb_build_array('google_meet_meeting_links', 'google_meet_connection_tests')),
        'Google Meet connector (migration 99989).');
