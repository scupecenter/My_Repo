-- 9993_external_integrations_calendar: calendar sync as an external integration kind (off by default).
-- Mirror: db/sql/9993_external_integrations_calendar.sql (kept identical to prisma/migrations/9993_external_integrations_calendar/migration.sql).
--
-- WHAT THIS CHANGES. Calendar sync joins the external integrations (migration 4296) as kind 'calendar'.
-- This closes the "calendar sync is not built" gap noted in HANDOVER (N-094).
--   * Settings: 'calendar' joins the kind list (display order 8). A System Admin enables it in
--     Settings > Security > Integrations with its config (calendar_provider google/outlook, calendar_id,
--     client_id, tenant_id, outlook_user_id for Outlook app-only, timezone, direction,
--     sync_interval_minutes) and its secret envelope entered part by part
--     (google_service_account_key / outlook_client_secret), stored encrypted and never returned.
--     The connection test runs before activation (configured but off) and is recorded as a
--     calendar_events connection_test row; push/pull/links/freebusy refuse while off.
--     Enabling needs calendar_provider + calendar_id (service check) and the secret (existing
--     ext_setting_save rule). The API acquires access tokens itself (Google RS256 JWT exchange, Outlook
--     client-credentials flow; no pasted-token fallback); no token is hardcoded.
--   * Links: calendar_links rows link a system row to one provider event. entity_type is task, record or
--     site and local_id IS the system row id (uuid); the door verifies the row exists (task ->
--     task_instances, record -> register_records, site -> sites) and refuses an unknown id, so every
--     relation resolves. calendar_events rows link to their link through link_id (foreign key).
--   * Relations: calendar_links UNIQUE (provider, calendar_id, external_event_id) and UNIQUE (provider,
--     entity_type, local_id); calendar_events.dedup_key UNIQUE (a redelivery is a duplicate, never
--     processed twice); external_event_id is the provider event id.
--   * Triggers: outbound, POST /settings/integrations/external/calendar/links/:id/push (admin, reason,
--     audited) creates/updates the provider event from the linked task's dates; GET
--     /settings/integrations/external/calendar/freebusy reads busy times; inbound,
--     POST /settings/integrations/external/calendar/pull (admin, reason, audited, time_min/time_max) lists
--     provider events and applies each through calendar_event_inbound. A provider event whose dates differ
--     from the linked task is a conflict, never silently applied. There is no inbound webhook in v1:
--     provider push channels need registration; pull is the inbound path. Scheduled sync: the signed
--     calendar_sync job (job_registry, seeded ON) runs pull/push automatically every
--     sync_interval_minutes (5-1440, default 15) respecting direction, once the kind is enabled;
--     the manual endpoints stay as admin overrides.
--   * Input: outbound takes the link + the source task (task_instances.planned_start -> start,
--     planned_date/due_date -> end; title from task_definitions.name_en + sites.site_code) + stored config
--     + an acquired access token. Inbound takes the provider event list in the requested window.
--     Output: outbound writes the provider event (Google Calendar events.insert/patch or Graph
--     /calendars/{id}/events) and stores the provider event id on the link; inbound upserts links and
--     writes calendar_events rows, flagging conflicts on the link.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9993/9986/9987/99986):
-- the settings-kind CHECK is rebuilt additively from the kinds already present in the live constraint plus
-- 'calendar', and ext_settings_json() / ext_setting_save() are patched from pg_get_functiondef() (9611 style),
-- so no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed, 'calendar' is added.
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
  IF NOT ('calendar' = ANY(kinds)) THEN kinds := array_append(kinds, 'calendar'); END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('calendar', 8) to the kind list (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''calendar''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''calendar'', 8)');
  END IF;
END $$;

-- ext_setting_save(): accept 'calendar' (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''calendar''' IN d) = 0 THEN
    IF position('''scim'', ''esign''' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '''scim'', ''esign''', '''calendar'', ''scim'', ''esign''');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.calendar_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider         text NOT NULL CHECK (provider IN ('google', 'outlook')),
  calendar_id      text NOT NULL CHECK (char_length(btrim(calendar_id)) BETWEEN 1 AND 500),
  entity_type      text NOT NULL CHECK (entity_type IN ('task', 'record', 'site')),
  local_id         text NOT NULL CHECK (char_length(btrim(local_id)) BETWEEN 1 AND 200),
  external_event_id text,
  title            text NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  start_date       timestamptz,
  end_date         timestamptz,
  direction        text NOT NULL DEFAULT 'two_way' CHECK (direction IN ('two_way', 'inbound', 'outbound')),
  status           text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked', 'synced', 'conflict', 'error', 'paused')),
  local_version    text,
  external_version text,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  last_error       text,
  last_synced_at   timestamptz,
  created_by       uuid REFERENCES public.users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, calendar_id, external_event_id),
  UNIQUE (provider, entity_type, local_id)
);
CREATE TABLE IF NOT EXISTS public.calendar_events (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider          text NOT NULL CHECK (provider IN ('google', 'outlook')),
  calendar_id       text NOT NULL CHECK (char_length(btrim(calendar_id)) BETWEEN 1 AND 500),
  direction         text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  event_type        text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 120),
  external_event_id text,
  link_id           uuid REFERENCES public.calendar_links (id),
  dedup_key         text NOT NULL UNIQUE CHECK (char_length(btrim(dedup_key)) BETWEEN 1 AND 512),
  status            text NOT NULL DEFAULT 'received'
                    CHECK (status IN ('received', 'queued', 'processed', 'sent', 'failed', 'conflict')),
  payload           jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  note              text,
  received_at       timestamptz NOT NULL DEFAULT now(),
  processed_at      timestamptz
);
CREATE INDEX IF NOT EXISTS calendar_events_provider_idx ON public.calendar_events (provider, calendar_id, received_at DESC);
CREATE INDEX IF NOT EXISTS calendar_events_link_idx ON public.calendar_events (link_id);

-- Explicit (static) RLS enable+force: 9993 sorts after the 9979 blanket force, so these
-- tables cannot rely on it; the dynamic loop below repeats it idempotently.
ALTER TABLE public.calendar_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events FORCE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_links', 'calendar_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): the tables are closed to pmis_app by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_links', 'calendar_events'] LOOP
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

CREATE OR REPLACE FUNCTION public.calendar_link_json(p public.calendar_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'provider', p.provider, 'calendar_id', p.calendar_id,
    'entity_type', p.entity_type, 'local_id', p.local_id, 'external_event_id', p.external_event_id,
    'title', p.title, 'start_date', p.start_date, 'end_date', p.end_date, 'direction', p.direction,
    'status', p.status, 'local_version', p.local_version, 'external_version', p.external_version,
    'payload', p.payload, 'last_error', p.last_error, 'last_synced_at', p.last_synced_at,
    'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

-- The local row a link names must exist, so every relation resolves; an unknown id is refused.
CREATE OR REPLACE FUNCTION public.calendar_local_exists(p_entity text, p_local text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE p_entity
    WHEN 'task' THEN EXISTS (SELECT 1 FROM public.task_instances WHERE id::text = p_local)
    WHEN 'site' THEN EXISTS (SELECT 1 FROM public.sites WHERE id::text = p_local)
    WHEN 'record' THEN EXISTS (SELECT 1 FROM public.register_records WHERE id::text = p_local)
    ELSE false END
$$;

-- Write proof for the Calendar doors: a signed-in person with the integration write right, or the
-- signed calendar_sync background job (no person) that runs the scheduled sync automatically.
CREATE OR REPLACE FUNCTION public.calendar_require_write_or_job() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') = 'calendar_sync' THEN RETURN; END IF;
  PERFORM public.ext_require_write();
END $$;

-- Due links for the scheduled push (signed calendar_sync job only): outbound-capable links,
-- oldest-updated first, bounded. The API pushes each through calendar_event_outbound.
CREATE OR REPLACE FUNCTION public.calendar_links_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed calendar_sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('calendar');
  RETURN jsonb_build_object('ids', COALESCE((
    SELECT jsonb_agg(id ORDER BY updated_at) FROM (
      SELECT id, updated_at FROM public.calendar_links
       WHERE direction IN ('two_way', 'outbound')
       ORDER BY updated_at LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)) due),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.calendar_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  row public.calendar_links%ROWTYPE;
  v_provider text := lower(btrim(COALESCE(p_json->>'provider', '')));
  v_cal text := btrim(COALESCE(p_json->>'calendar_id', ''));
  v_entity text := lower(btrim(COALESCE(p_json->>'entity_type', '')));
  v_local text := btrim(COALESCE(p_json->>'local_id', ''));
BEGIN
  PERFORM public.ext_require_enabled('calendar');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF v_provider NOT IN ('google', 'outlook') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A calendar provider (google or outlook) is required.'));
  END IF;
  IF v_cal = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A calendar id is required.'));
  END IF;
  IF v_entity NOT IN ('task', 'record', 'site') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'entity_type is task, record or site.'));
  END IF;
  IF v_local = '' OR NOT public.calendar_local_exists(v_entity, v_local) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such local record.'));
  END IF;
  INSERT INTO public.calendar_links (provider, calendar_id, entity_type, local_id, external_event_id,
    title, start_date, end_date, direction, local_version, external_version, payload, created_by)
  VALUES (v_provider, v_cal, v_entity, v_local,
          NULLIF(btrim(COALESCE(p_json->>'external_event_id', '')), ''),
          COALESCE(p_json->>'title', ''),
          NULLIF(p_json->>'start', '')::timestamptz, NULLIF(p_json->>'end', '')::timestamptz,
          COALESCE(NULLIF(p_json->>'direction', ''), 'two_way'),
          NULLIF(p_json->>'local_version', ''), NULLIF(p_json->>'external_version', ''),
          COALESCE(p_json->'payload', '{}'::jsonb), public.app_actor())
  ON CONFLICT (provider, entity_type, local_id) DO UPDATE SET
    calendar_id = EXCLUDED.calendar_id,
    external_event_id = COALESCE(EXCLUDED.external_event_id, public.calendar_links.external_event_id),
    title = EXCLUDED.title,
    start_date = COALESCE(EXCLUDED.start_date, public.calendar_links.start_date),
    end_date = COALESCE(EXCLUDED.end_date, public.calendar_links.end_date),
    direction = EXCLUDED.direction, local_version = EXCLUDED.local_version,
    payload = EXCLUDED.payload, status = 'linked', last_error = NULL, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('calendar_link_save', 'calendar_link', row.id::text, NULL,
    jsonb_build_object('provider', row.provider, 'entity_type', row.entity_type,
                       'local_id', row.local_id, 'external_event_id', row.external_event_id), btrim(p_reason));
  RETURN public.calendar_link_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_links_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.calendar_link_json(l) ORDER BY l.updated_at DESC) FROM public.calendar_links l),
    '[]'::jsonb),
    'events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'provider', e.provider, 'direction', e.direction,
      'event_type', e.event_type, 'external_event_id', e.external_event_id, 'status', e.status,
      'note', e.note, 'received_at', e.received_at) ORDER BY e.received_at DESC)
    FROM (SELECT * FROM public.calendar_events ORDER BY received_at DESC LIMIT 50) e),
    '[]'::jsonb));
END $$;

-- Outbound push record (System Admin): resolves the effective event from the link and the source task, so the
-- API sends real dates. The API then calls the provider and marks the result.
CREATE OR REPLACE FUNCTION public.calendar_event_outbound(p_link uuid, p_dedup text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  link public.calendar_links%ROWTYPE; ev public.calendar_events%ROWTYPE;
  v_title text; v_start timestamptz; v_end timestamptz;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO link FROM public.calendar_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled('calendar');
  IF link.direction = 'inbound' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This link is inbound only.'));
  END IF;
  v_title := NULLIF(btrim(link.title), '');
  v_start := link.start_date;
  v_end := link.end_date;
  IF link.entity_type = 'task' THEN
    SELECT COALESCE(v_title, td.name_en || ' — ' || s.site_code),
           COALESCE(v_start, t.planned_start, t.planned_date),
           COALESCE(v_end, t.planned_date, t.due_date)
      INTO v_title, v_start, v_end
      FROM public.task_instances t
      JOIN public.task_definitions td ON td.id = t.task_def_id
      JOIN public.sites s ON s.id = t.site_id
     WHERE t.id::text = link.local_id;
  ELSIF link.entity_type = 'site' THEN
    SELECT COALESCE(v_title, s.name || ' — ' || s.site_code) INTO v_title
      FROM public.sites s WHERE s.id::text = link.local_id;
  END IF;
  IF v_start IS NULL AND v_end IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'This link has no dates to sync.'));
  END IF;
  INSERT INTO public.calendar_events (provider, calendar_id, direction, event_type, external_event_id,
    link_id, dedup_key, status, payload)
  VALUES (link.provider, link.calendar_id, 'outbound', 'push', link.external_event_id, link.id,
          p_dedup, 'queued', jsonb_build_object('title', v_title, 'start', v_start, 'end', v_end))
  RETURNING * INTO ev;
  PERFORM public.ext_audit('calendar_event_outbound', 'calendar_event', ev.id::text, NULL,
    jsonb_build_object('provider', link.provider, 'external_event_id', link.external_event_id),
    btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'provider', link.provider, 'calendar_id', link.calendar_id,
    'external_event_id', link.external_event_id, 'entity_type', link.entity_type, 'local_id', link.local_id,
    'title', v_title, 'start', v_start, 'end', v_end, 'status', ev.status);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_event_mark(p_event uuid, p_status text, p_note text, p_external_event_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev public.calendar_events%ROWTYPE;
BEGIN
  PERFORM public.calendar_require_write_or_job();  -- signed-in integration writer, or the signed calendar_sync job
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.calendar_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event RETURNING * INTO ev;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.calendar_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      external_event_id = COALESCE(NULLIF(btrim(COALESCE(p_external_event_id, '')), ''), external_event_id),
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  PERFORM public.ext_audit('calendar_event_mark', 'calendar_event', ev.id::text, NULL,
    jsonb_build_object('status', ev.status, 'note', p_note), 'Calendar push result.');
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

-- Inbound apply (System Admin pull): a redelivery is a duplicate, never processed twice; an event whose dates
-- differ from the linked task is a conflict, never silently applied.
CREATE OR REPLACE FUNCTION public.calendar_event_inbound(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_provider text := lower(btrim(COALESCE(p_json->>'provider', '')));
  v_cal text := btrim(COALESCE(p_json->>'calendar_id', ''));
  v_ext text := NULLIF(btrim(COALESCE(p_json->>'external_event_id', '')), '');
  ev public.calendar_events%ROWTYPE; link public.calendar_links%ROWTYPE;
  v_status text := 'processed'; v_note text;
  v_start timestamptz := NULLIF(p_json->>'start', '')::timestamptz;
  v_end timestamptz := NULLIF(p_json->>'end', '')::timestamptz;
BEGIN
  PERFORM public.ext_require_enabled('calendar');
  PERFORM public.calendar_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  IF v_provider NOT IN ('google', 'outlook') OR v_cal = '' OR v_ext IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'provider, calendar_id and external_event_id are required.'));
  END IF;
  INSERT INTO public.calendar_events (provider, calendar_id, direction, event_type, external_event_id,
    dedup_key, payload)
  VALUES (v_provider, v_cal, 'inbound', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'update'),
          v_ext, v_provider || ':' || v_cal || ':' || v_ext, COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  SELECT * INTO link FROM public.calendar_links
   WHERE provider = v_provider AND calendar_id = v_cal AND external_event_id = v_ext FOR UPDATE;
  IF NOT FOUND AND NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '') IS NOT NULL
     AND NULLIF(p_json->>'entity_type', '') IS NOT NULL
     AND public.calendar_local_exists(p_json->>'entity_type', btrim(p_json->>'local_id')) THEN
    INSERT INTO public.calendar_links (provider, calendar_id, entity_type, local_id, external_event_id,
      title, start_date, end_date, payload)
    VALUES (v_provider, v_cal, p_json->>'entity_type', btrim(p_json->>'local_id'), v_ext,
            COALESCE(p_json->>'title', ''), v_start, v_end, COALESCE(p_json->'payload', '{}'::jsonb))
    ON CONFLICT (provider, entity_type, local_id) DO UPDATE SET updated_at = now()
    RETURNING * INTO link;
  END IF;
  IF link.id IS NULL THEN
    v_note := 'unlinked: no calendar link for this event';
  ELSIF link.direction = 'outbound' THEN
    v_status := 'conflict';
    v_note := 'link is outbound only; the provider change needs a manual decision';
    UPDATE public.calendar_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
  ELSIF (link.start_date IS NOT NULL AND v_start IS NOT NULL AND link.start_date <> v_start)
     OR (link.end_date IS NOT NULL AND v_end IS NOT NULL AND link.end_date <> v_end) THEN
    v_status := 'conflict';
    v_note := 'dates differ from the linked task; the link needs a manual decision';
    UPDATE public.calendar_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
  ELSE
    UPDATE public.calendar_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
      title = COALESCE(NULLIF(btrim(COALESCE(p_json->>'title', '')), ''), title),
      start_date = COALESCE(v_start, start_date), end_date = COALESCE(v_end, end_date),
      external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
      payload = payload || COALESCE(p_json->'payload', '{}'::jsonb), updated_at = now()
      WHERE id = link.id RETURNING * INTO link;
    v_note := 'applied to link ' || link.id::text;
  END IF;
  UPDATE public.calendar_events SET status = v_status, note = v_note, link_id = link.id,
    processed_at = now() WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('calendar_event_inbound', 'calendar_event', ev.id::text, NULL,
    jsonb_build_object('provider', v_provider, 'status', v_status, 'external_event_id', v_ext),
    'Inbound calendar pull.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', v_status,
    'note', v_note, 'link_id', link.id);
END $$;

-- Connection-test record (System Admin): the test door is allowed before activation
-- (configured but still off), so this recorder deliberately does NOT require the kind to be
-- enabled; the write right and an audited reason are still required. Push/pull/link doors
-- keep ext_require_enabled('calendar') and refuse while off.
CREATE OR REPLACE FUNCTION public.calendar_test_record(p_provider text, p_calendar_id text,
  p_ok boolean, p_note text, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev public.calendar_events%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('google', 'outlook') OR btrim(COALESCE(p_calendar_id, '')) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'provider and calendar_id are required.'));
  END IF;
  INSERT INTO public.calendar_events (provider, calendar_id, direction, event_type,
    dedup_key, status, payload, note, processed_at)
  VALUES (p_provider, btrim(p_calendar_id), 'outbound', 'connection_test',
          'connection_test:' || gen_random_uuid()::text,
          CASE WHEN p_ok THEN 'sent' ELSE 'failed' END,
          jsonb_build_object('enabled', COALESCE(p_enabled, false)),
          left(COALESCE(p_note, ''), 500), now())
  RETURNING * INTO ev;
  PERFORM public.ext_audit('calendar_test_record', 'calendar_event', ev.id::text, NULL,
    jsonb_build_object('provider', p_provider, 'ok', p_ok, 'enabled', COALESCE(p_enabled, false)),
    btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status);
END $$;

-- Data reset: KEEP (integration configuration and sync history are organisation records and audit history).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('calendar_links' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''calendar_links'', ''calendar_events'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_require_write_or_job()', 'calendar_links_due(integer)',
      'calendar_link_json(calendar_links)', 'calendar_local_exists(text,text)',
      'calendar_link_save(jsonb,text)', 'calendar_links_json()',
      'calendar_event_outbound(uuid,text,text)', 'calendar_event_mark(uuid,text,text,text)',
      'calendar_event_inbound(jsonb,text)', 'calendar_test_record(text,text,boolean,text,boolean,text)'] LOOP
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
    GRANT EXECUTE ON FUNCTION calendar_links_due(integer),
      calendar_link_save(jsonb, text), calendar_links_json(),
      calendar_event_outbound(uuid, text, text), calendar_event_mark(uuid, text, text, text),
      calendar_event_inbound(jsonb, text),
      calendar_test_record(text, text, boolean, text, boolean, text)
      TO pmis_app;
  END IF;
END $$;

-- Scheduled sync registration: seeded ON, so enabling Calendar is the only activation
-- step; an admin can still switch the loop off in Settings > Logs > Scheduler (calendar_sync).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active)
VALUES ('calendar_sync', 'Calendar scheduled sync', 'مزامنة التقويم المجدولة', 'minutes', true)
ON CONFLICT (code) DO UPDATE SET is_active = true, cadence = 'minutes',
  label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_calendar_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_calendar',
          'tables', jsonb_build_array('calendar_links', 'calendar_events')),
        'External integration kind calendar (migration 9993).');
