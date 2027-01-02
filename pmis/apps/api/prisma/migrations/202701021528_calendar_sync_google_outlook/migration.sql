-- 202701021528_calendar_sync_google_outlook: Google Calendar and Outlook calendar sync (point 25).
-- Mirror: db/sql/202701021528_calendar_sync_google_outlook.sql (kept identical to
-- prisma/migrations/202701021528_calendar_sync_google_outlook/migration.sql).
--
-- WHAT THIS CHANGES. Google Calendar and Outlook join the external integrations as kinds
-- 'google_calendar' (display order 24) and 'outlook_calendar' (display order 25), off by
-- default. A System Admin links the account from Settings (OAuth authorization-code flow,
-- refresh token sealed in the secret envelope and renewed automatically), picks calendars
-- from the provider list, sets direction, interval and window, and activates: the scheduled
-- calendar_sync job and the manual synchronization button then run the same two-way pass
-- between Connect meetings and the selected calendars, with the conflict rules of
-- src/calendar/calendar-sync.ts. Tables: calendar_sync_links (one row per meeting/calendar
-- pair, with both update stamps for loop prevention), calendar_sync_runs (one row per pass),
-- calendar_oauth_states (single-use hashed OAuth state). Guarded, RLS definer-only,
-- data-reset KEEP. Additive and safe to repeat, in any order with the other kind migrations:
-- the settings-kind CHECK is rebuilt additively and ext_settings_json()/ext_setting_save()
-- are patched from pg_get_functiondef(), so no kind added by another migration is dropped.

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
  IF NOT ('google_calendar' = ANY(kinds)) THEN kinds := array_append(kinds, 'google_calendar'); END IF;
  IF NOT ('outlook_calendar' = ANY(kinds)) THEN kinds := array_append(kinds, 'outlook_calendar'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''google_calendar''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) > 0 THEN
      EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''google_calendar'', 24), (''outlook_calendar'', 25)');
    ELSIF position('(''teams'', 6)' IN d) > 0 THEN
      EXECUTE replace(d, '(''teams'', 6)', '(''teams'', 6), (''google_calendar'', 24), (''outlook_calendar'', 25)');
    ELSE
      RAISE EXCEPTION 'ext_settings_json: no known kind entry to patch';
    END IF;
  END IF;
END $$;

DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''google_calendar''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''google_calendar'', ''outlook_calendar'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.calendar_sync_links (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                text NOT NULL CHECK (kind IN ('google_calendar', 'outlook_calendar')),
  calendar_id         text NOT NULL CHECK (char_length(btrim(calendar_id)) BETWEEN 1 AND 512),
  meeting_id          uuid NOT NULL REFERENCES public.connect_meetings(id) ON UPDATE CASCADE ON DELETE CASCADE,
  external_id         text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 512),
  etag                text CHECK (etag IS NULL OR char_length(etag) <= 512),
  internal_updated_at timestamptz,
  external_updated_at timestamptz,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted', 'conflict')),
  last_synced_at      timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, calendar_id, external_id),
  UNIQUE (kind, calendar_id, meeting_id)
);
CREATE INDEX IF NOT EXISTS calendar_sync_links_kind_idx
  ON public.calendar_sync_links (kind, calendar_id, last_synced_at DESC);

CREATE TABLE IF NOT EXISTS public.calendar_sync_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('google_calendar', 'outlook_calendar')),
  calendar_id text CHECK (calendar_id IS NULL OR char_length(calendar_id) <= 512),
  status      text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed', 'dry_run')),
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  error       text CHECK (error IS NULL OR char_length(error) <= 1000),
  actor_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calendar_sync_runs_kind_idx
  ON public.calendar_sync_runs (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS public.calendar_oauth_states (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('google_calendar', 'outlook_calendar')),
  state_hash text NOT NULL UNIQUE CHECK (char_length(state_hash) = 64),
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_sync_links', 'calendar_sync_runs', 'calendar_oauth_states'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')));
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.calendar_sync_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_sync_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_sync_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_oauth_states FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.cal_sync_require_kind(p_kind text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_kind NOT IN ('google_calendar', 'outlook_calendar') THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_require_write_or_job() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') = 'calendar_sync' THEN RETURN; END IF;
  PERFORM public.ext_require_write();
END $$;

-- Server-only door for the signed calendar_sync job: config + encrypted secret, no person.
CREATE OR REPLACE FUNCTION public.cal_sync_job_setting(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed calendar_sync job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.cal_sync_require_kind(p_kind);
  RETURN (SELECT jsonb_build_object('kind', p_kind, 'enabled', public.ext_enabled(p_kind),
    'config', COALESCE(s.config, '{}'::jsonb), 'secret_enc', s.secret_enc)
  FROM (SELECT 1) one LEFT JOIN public.ext_integration_settings s ON s.kind = p_kind);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_oauth_state_create(p_kind text, p_state_hash text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.calendar_oauth_states%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_kind(p_kind);
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.calendar_oauth_states WHERE expires_at < now() OR used_at IS NOT NULL;
  INSERT INTO public.calendar_oauth_states (kind, state_hash, created_by, expires_at)
  VALUES (p_kind, p_state_hash, public.app_actor(), now() + interval '10 minutes')
  RETURNING * INTO row;
  PERFORM public.ext_audit('calendar_oauth_start', 'ext_integration_setting', p_kind, NULL,
    jsonb_build_object('expires_at', row.expires_at), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'expires_at', row.expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_oauth_state_consume(p_kind text, p_state_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.calendar_oauth_states%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_kind(p_kind);
  PERFORM public.ext_require_write();
  UPDATE public.calendar_oauth_states SET used_at = now()
   WHERE kind = p_kind AND state_hash = p_state_hash AND used_at IS NULL AND expires_at > now()
   RETURNING * INTO row;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The OAuth state is unknown, expired or already used. Start the connection again.'));
  END IF;
  RETURN jsonb_build_object('kind', p_kind, 'consumed', true);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_link_json(p public.calendar_sync_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'kind', p.kind, 'calendar_id', p.calendar_id,
    'meeting_id', p.meeting_id, 'external_id', p.external_id, 'etag', p.etag,
    'internal_updated_at', p.internal_updated_at, 'external_updated_at', p.external_updated_at,
    'status', p.status, 'last_synced_at', p.last_synced_at,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

CREATE OR REPLACE FUNCTION public.cal_sync_links_json(p_kind text, p_calendar_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.cal_sync_require_kind(p_kind);
  PERFORM public.cal_sync_require_write_or_job();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.cal_sync_link_json(l) ORDER BY l.last_synced_at DESC)
    FROM (SELECT * FROM public.calendar_sync_links
           WHERE kind = p_kind AND (p_calendar_id IS NULL OR calendar_id = p_calendar_id)
           ORDER BY last_synced_at DESC LIMIT 2500) l),
    '[]'::jsonb));
END $$;

-- Server-only link save: the API applied the provider change first; re-syncing updates, never duplicates.
CREATE OR REPLACE FUNCTION public.cal_sync_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.calendar_sync_links%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_kind(p_json->>'kind');
  PERFORM public.ext_require_enabled(p_json->>'kind');
  PERFORM public.cal_sync_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.calendar_sync_links (kind, calendar_id, meeting_id, external_id, etag,
      internal_updated_at, external_updated_at, status, last_synced_at)
  VALUES (p_json->>'kind', btrim(p_json->>'calendar_id'), (p_json->>'meeting_id')::uuid,
          btrim(p_json->>'external_id'), NULLIF(p_json->>'etag', ''),
          NULLIF(p_json->>'internal_updated_at', '')::timestamptz,
          NULLIF(p_json->>'external_updated_at', '')::timestamptz,
          COALESCE(NULLIF(p_json->>'status', ''), 'active'), now())
  ON CONFLICT (kind, calendar_id, meeting_id) DO UPDATE
     SET external_id = EXCLUDED.external_id, etag = EXCLUDED.etag,
         internal_updated_at = EXCLUDED.internal_updated_at,
         external_updated_at = EXCLUDED.external_updated_at,
         status = EXCLUDED.status, last_synced_at = now(), updated_at = now()
  RETURNING * INTO row;
  RETURN public.cal_sync_link_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_link_delete(p_kind text, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.calendar_sync_links%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_kind(p_kind);
  PERFORM public.cal_sync_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.calendar_sync_links WHERE id = p_id AND kind = p_kind RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('calendar_sync_link_delete', 'calendar_sync_link', row.id::text,
    public.cal_sync_link_json(row), NULL, btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', row.id);
END $$;

-- Internal events of the sync window: Connect meetings with participant emails.
CREATE OR REPLACE FUNCTION public.cal_sync_meetings_json(p_from timestamptz, p_to timestamptz, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.cal_sync_require_write_or_job();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', m.id, 'title', m.title, 'body', m.body, 'location', m.location,
      'starts_at', m.starts_at, 'ends_at', m.ends_at, 'status', m.status,
      'updated_at', m.updated_at,
      'attendees', COALESCE((SELECT jsonb_agg(u.email ORDER BY u.email)
        FROM public.connect_meeting_participants mp JOIN public.users u ON u.id = mp.user_id
        WHERE mp.meeting_id = m.id AND u.email IS NOT NULL), '[]'::jsonb))
      ORDER BY m.starts_at)
    FROM (SELECT * FROM public.connect_meetings
           WHERE starts_at < p_to AND ends_at > p_from
           ORDER BY starts_at LIMIT LEAST(GREATEST(p_limit, 1), 2500)) m),
    '[]'::jsonb));
END $$;

-- Apply one external event to the internal calendar: create, update or cancel the meeting.
-- The organizer is the configured account user when known, else the acting admin; a job pass
-- with neither refuses the create and the run records the failure, never a guessed owner.
CREATE OR REPLACE FUNCTION public.cal_sync_meeting_apply(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_meeting uuid := NULLIF(p_json->>'meeting_id', '')::uuid;
  v_organizer uuid;
  row public.connect_meetings%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  SELECT id INTO v_organizer FROM public.users
   WHERE lower(email) = lower(COALESCE(p_json->>'organizer_email', '')) LIMIT 1;
  v_organizer := COALESCE(v_organizer, public.app_actor());
  IF v_meeting IS NULL THEN
    IF v_organizer IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', 'No organizer user matches account_email; set it in Settings before inbound sync creates meetings.'));
    END IF;
    INSERT INTO public.connect_meetings (title, body, starts_at, ends_at, location, status, created_by)
    VALUES (left(COALESCE(NULLIF(btrim(p_json->>'title'), ''), 'Calendar event'), 200),
            left(COALESCE(p_json->>'description', ''), 5000),
            (p_json->>'starts_at')::timestamptz, (p_json->>'ends_at')::timestamptz,
            NULLIF(left(COALESCE(p_json->>'location', ''), 200), ''),
            CASE WHEN COALESCE((p_json->>'deleted')::boolean, false) THEN 'cancelled' ELSE 'scheduled' END,
            v_organizer)
    RETURNING * INTO row;
    INSERT INTO public.connect_meeting_participants (meeting_id, user_id, role, added_by)
    VALUES (row.id, v_organizer, 'organizer', v_organizer)
    ON CONFLICT (meeting_id, user_id) DO NOTHING;
  ELSE
    UPDATE public.connect_meetings SET
      title = left(COALESCE(NULLIF(btrim(p_json->>'title'), ''), title), 200),
      body = left(COALESCE(p_json->>'description', body), 5000),
      starts_at = COALESCE(NULLIF(p_json->>'starts_at', '')::timestamptz, starts_at),
      ends_at = COALESCE(NULLIF(p_json->>'ends_at', '')::timestamptz, ends_at),
      location = NULLIF(left(COALESCE(p_json->>'location', location, ''), 200), ''),
      status = CASE WHEN COALESCE((p_json->>'deleted')::boolean, false) THEN 'cancelled' ELSE 'scheduled' END,
      cancelled_at = CASE WHEN COALESCE((p_json->>'deleted')::boolean, false) THEN now() ELSE NULL END,
      version = version + 1, updated_at = now()
    WHERE id = v_meeting
    RETURNING * INTO row;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  INSERT INTO public.connect_meeting_participants (meeting_id, user_id, role, added_by)
  SELECT row.id, u.id, 'required', v_organizer
    FROM public.users u
   WHERE lower(u.email) IN (SELECT lower(x) FROM jsonb_array_elements_text(
           COALESCE(p_json->'attendees', '[]'::jsonb)) AS x)
  ON CONFLICT (meeting_id, user_id) DO NOTHING;
  PERFORM public.ext_audit('calendar_sync_meeting_apply', 'connect_meeting', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'title', row.title), btrim(p_reason));
  RETURN jsonb_build_object('id', row.id, 'title', row.title, 'status', row.status,
    'starts_at', row.starts_at, 'ends_at', row.ends_at, 'updated_at', row.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_run_record(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.calendar_sync_runs%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_kind(p_json->>'kind');
  PERFORM public.cal_sync_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.calendar_sync_runs (kind, calendar_id, status, detail, error, actor_id)
  VALUES (p_json->>'kind', NULLIF(p_json->>'calendar_id', ''),
          CASE WHEN p_json->>'status' IN ('ok', 'failed', 'dry_run') THEN p_json->>'status' ELSE 'ok' END,
          COALESCE(p_json->'detail', '{}'::jsonb), NULLIF(left(COALESCE(p_json->>'error', ''), 1000), ''),
          public.app_actor())
  RETURNING * INTO row;
  RETURN jsonb_build_object('id', row.id, 'kind', row.kind, 'status', row.status, 'created_at', row.created_at);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_status_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run public.calendar_sync_runs%ROWTYPE;
BEGIN
  PERFORM public.cal_sync_require_kind(p_kind);
  PERFORM public.ext_require_read();
  SELECT * INTO run FROM public.calendar_sync_runs WHERE kind = p_kind ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('kind', p_kind, 'enabled', public.ext_enabled(p_kind),
    'links', (SELECT count(*) FROM public.calendar_sync_links WHERE kind = p_kind),
    'last_run', CASE WHEN run.id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', run.status, 'detail', run.detail, 'error', run.error, 'created_at', run.created_at) END);
END $$;

CREATE OR REPLACE FUNCTION public.cal_sync_runs_json(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.cal_sync_require_kind(p_kind);
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', r.id, 'calendar_id', r.calendar_id, 'status', r.status,
      'detail', r.detail, 'error', r.error, 'created_at', r.created_at) ORDER BY r.created_at DESC)
    FROM (SELECT * FROM public.calendar_sync_runs WHERE kind = p_kind ORDER BY created_at DESC LIMIT 50) r),
    '[]'::jsonb));
END $$;

-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021528_calendar_sync_google_outlook).
SELECT public.cat_reset_table_upsert('calendar_sync_links', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021528_calendar_sync_google_outlook)');
SELECT public.cat_reset_table_upsert('calendar_sync_runs', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021528_calendar_sync_google_outlook)');
SELECT public.cat_reset_table_upsert('calendar_oauth_states', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021528_calendar_sync_google_outlook)');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['cal_sync_require_kind(text)', 'cal_sync_require_write_or_job()',
      'cal_sync_job_setting(text)', 'cal_sync_oauth_state_create(text,text,text)',
      'cal_sync_oauth_state_consume(text,text)', 'cal_sync_link_json(calendar_sync_links)',
      'cal_sync_links_json(text,text)', 'cal_sync_link_save(jsonb,text)',
      'cal_sync_link_delete(text,uuid,text)',
      'cal_sync_meetings_json(timestamptz,timestamptz,integer)',
      'cal_sync_meeting_apply(jsonb,text)', 'cal_sync_run_record(jsonb,text)',
      'cal_sync_status_json(text)', 'cal_sync_runs_json(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_require_read(), ext_require_write(),
    ext_audit(text, text, text, jsonb, jsonb, text), wf_err(text, jsonb) TO sham_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION cal_sync_job_setting(text),
      cal_sync_oauth_state_create(text, text, text), cal_sync_oauth_state_consume(text, text),
      cal_sync_links_json(text, text), cal_sync_link_save(jsonb, text),
      cal_sync_link_delete(text, uuid, text),
      cal_sync_meetings_json(timestamptz, timestamptz, integer),
      cal_sync_meeting_apply(jsonb, text), cal_sync_run_record(jsonb, text),
      cal_sync_status_json(text), cal_sync_runs_json(text)
      TO sham_app;
  END IF;
END $$;

-- Scheduled two-way pass: seeded ON (the kind toggle + sync_enabled are the activation
-- decision; an admin can still switch this loop off in Logs > Job runs).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('calendar_sync', 'Google/Outlook calendar synchronization', 'مزامنة تقويم Google/Outlook', 'hourly')
ON CONFLICT (code) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_google_outlook_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'calendar_sync_google_outlook',
          'tables', jsonb_build_array('calendar_sync_links', 'calendar_sync_runs', 'calendar_oauth_states')),
        'External integration kinds google_calendar and outlook_calendar (migration 999672).');
