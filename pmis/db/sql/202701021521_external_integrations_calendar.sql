-- 202701021521_external_integrations_calendar: calendar sync as an external integration kind (off by default).
-- Mirror: db/sql/202701021521_external_integrations_calendar.sql (kept identical to prisma/migrations/202701021521_external_integrations_calendar/migration.sql).
--
-- WHAT THIS CHANGES. Calendar sync joins the external integrations (migration 4296) as kind 'calendar'.
-- This closes the "calendar sync is not built" gap noted in HANDOVER (N-094).
--   * Settings: 'calendar' joins the kind list (display order 8). A System Admin enables it in
--     Settings > Security > Integrations with its config (calendar_provider google/outlook, calendar_id,
--     client_id, tenant_id, outlook_user_id for Outlook app-only, timezone, direction,
--     sync_interval_minutes) and its secret envelope entered part by part
--     (google_service_account_key / outlook_client_secret), stored encrypted and never returned.
--     The connection test runs before activation (configured but off) and is recorded as a
--     sync_events (system 'calendar') connection_test row; push/pull/links/freebusy refuse while off.
--     Enabling needs calendar_provider + calendar_id (service check) and the secret (existing
--     ext_setting_save rule). The API acquires access tokens itself (Google RS256 JWT exchange, Outlook
--     client-credentials flow; no pasted-token fallback); no token is hardcoded.
--   * Links: the one shared sync_links table (migration 4296, system 'calendar',
--     payload.calendar.scope 'shared') links a system row to one provider event; there is no
--     parallel calendar link table. entity_type is task, record or site and local_id IS the system
--     row id (uuid); the door verifies the row exists (task -> task_instances, record ->
--     register_records, site -> sites) and refuses an unknown id, so every relation resolves.
--     sync_events rows (system 'calendar') link to their link through link_id (foreign key);
--     there is no parallel calendar event queue - outbound retry lives only in
--     automation_event_outbox.
--   * Relations: sync_links UNIQUE (system, entity_type, local_id) and UNIQUE (system, external_id),
--     where external_id is the scoped hash 'calendar:shared:' || md5(provider:calendar_id:event)
--     and the provider event id itself rides in payload.calendar.external_event_id;
--     sync_events.dedup_key UNIQUE (a redelivery is a duplicate, never processed twice).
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
--     writes sync_events rows, flagging conflicts on the link.
-- Additive and safe to repeat, in any order with the other external-integration-kind migrations (9993/9986/99994/99986):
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

-- No parallel calendar link/event tables: shared and per-person calendar links are sync_links
-- rows (system 'calendar') and the audited sync log/dedupe record is sync_events (system
-- 'calendar'), the same tables ERP/Jira use (migration 4296). Widen their system CHECKs
-- additively (every system already allowed stays allowed, 'calendar' is added), 9611 style.
DO $$
DECLARE
  t text; c record; m text[]; vals text[]; old_def text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sync_links', 'sync_events'] LOOP
    vals := ARRAY['erp', 'jira'];
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = ('public.' || t)::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%system%'
        AND pg_get_constraintdef(oid) LIKE '%erp%' LOOP
      old_def := c.def;
      FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
        IF NOT (m[1] = ANY(vals)) THEN vals := vals || m[1]; END IF;
      END LOOP;
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
    END LOOP;
    IF NOT ('calendar' = ANY(vals)) THEN vals := array_append(vals, 'calendar'); END IF;
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (system IN (%s))',
      t, t || '_system_check',
      (SELECT string_agg(quote_literal(v), ', ') FROM unnest(vals) AS v));
    -- Closed to the application role, definer doors only (4296 grants, repeated for calendar).
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')));
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.calendar_link_json(p public.sync_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id,
    'provider', p.payload->'calendar'->>'provider',
    'calendar_id', p.payload->'calendar'->>'calendar_id',
    'entity_type', p.entity_type, 'local_id', p.local_id,
    'external_event_id', p.payload->'calendar'->>'external_event_id',
    'title', COALESCE(p.payload->'calendar'->>'title', ''),
    'start_date', NULLIF(p.payload->'calendar'->>'start_date', '')::timestamptz,
    'end_date', NULLIF(p.payload->'calendar'->>'end_date', '')::timestamptz,
    'direction', p.direction,
    'status', p.status, 'local_version', p.local_version,
    'external_version', p.external_version,
    'payload', COALESCE(p.payload->'user', '{}'::jsonb),
    'last_error', p.last_error, 'last_synced_at', p.last_synced_at,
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
      SELECT id, updated_at FROM public.sync_links
       WHERE system = 'calendar' AND payload->'calendar'->>'scope' = 'shared'
         AND direction IN ('two_way', 'outbound')
       ORDER BY updated_at LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)) due),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.calendar_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  row public.sync_links%ROWTYPE;
  v_provider text := lower(btrim(COALESCE(p_json->>'provider', '')));
  v_cal text := btrim(COALESCE(p_json->>'calendar_id', ''));
  v_entity text := lower(btrim(COALESCE(p_json->>'entity_type', '')));
  v_local text := btrim(COALESCE(p_json->>'local_id', ''));
  v_ext text := NULLIF(btrim(COALESCE(p_json->>'external_event_id', '')), '');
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
  INSERT INTO public.sync_links (system, entity_type, local_id, external_id, direction,
    local_version, external_version, payload, created_by)
  VALUES ('calendar', v_entity, v_local,
          'calendar:shared:' || md5(v_provider || ':' || v_cal || ':' ||
            COALESCE(v_ext, v_entity || ':' || v_local)),
          COALESCE(NULLIF(p_json->>'direction', ''), 'two_way'),
          NULLIF(p_json->>'local_version', ''), NULLIF(p_json->>'external_version', ''),
          jsonb_build_object('calendar', jsonb_build_object('scope', 'shared',
            'provider', v_provider, 'calendar_id', v_cal, 'external_event_id', v_ext,
            'title', COALESCE(p_json->>'title', ''),
            'start_date', NULLIF(p_json->>'start', '')::timestamptz,
            'end_date', NULLIF(p_json->>'end', '')::timestamptz),
            'user', COALESCE(p_json->'payload', '{}'::jsonb)),
          public.app_actor())
  ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
    external_id = CASE WHEN v_ext IS NULL THEN public.sync_links.external_id
                       ELSE EXCLUDED.external_id END,
    direction = EXCLUDED.direction, local_version = EXCLUDED.local_version,
    payload = jsonb_build_object('calendar',
        (public.sync_links.payload->'calendar') || (EXCLUDED.payload->'calendar')
          || jsonb_build_object('external_event_id',
               COALESCE(v_ext, public.sync_links.payload->'calendar'->>'external_event_id'),
               'start_date', CASE WHEN EXCLUDED.payload->'calendar'->'start_date' = 'null'::jsonb
                                  THEN public.sync_links.payload->'calendar'->'start_date'
                                  ELSE EXCLUDED.payload->'calendar'->'start_date' END,
               'end_date', CASE WHEN EXCLUDED.payload->'calendar'->'end_date' = 'null'::jsonb
                                THEN public.sync_links.payload->'calendar'->'end_date'
                                ELSE EXCLUDED.payload->'calendar'->'end_date' END),
        'user', EXCLUDED.payload->'user'),
    status = 'linked', last_error = NULL, updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('calendar_link_save', 'calendar_link', row.id::text, NULL,
    jsonb_build_object('provider', v_provider, 'entity_type', row.entity_type,
                       'local_id', row.local_id, 'external_event_id', v_ext), btrim(p_reason));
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
    SELECT jsonb_agg(public.calendar_link_json(l) ORDER BY l.updated_at DESC)
      FROM public.sync_links l
     WHERE l.system = 'calendar' AND l.payload->'calendar'->>'scope' = 'shared'),
    '[]'::jsonb),
    'events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id,
      'provider', e.payload->>'provider', 'direction', e.direction,
      'event_type', e.event_type, 'external_event_id', e.external_id, 'status', e.status,
      'note', e.note, 'received_at', e.received_at) ORDER BY e.received_at DESC)
    FROM (SELECT * FROM public.sync_events
           WHERE system = 'calendar' ORDER BY received_at DESC LIMIT 50) e),
    '[]'::jsonb));
END $$;

-- Outbound push record (System Admin): resolves the effective event from the link and the source task, so the
-- API sends real dates. The API then calls the provider and marks the result.
CREATE OR REPLACE FUNCTION public.calendar_event_outbound(p_link uuid, p_dedup text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  link public.sync_links%ROWTYPE; ev public.sync_events%ROWTYPE;
  v_provider text; v_cal text; v_ext text;
  v_title text; v_start timestamptz; v_end timestamptz;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO link FROM public.sync_links
   WHERE id = p_link AND system = 'calendar'
     AND payload->'calendar'->>'scope' = 'shared' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled('calendar');
  IF link.direction = 'inbound' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This link is inbound only.'));
  END IF;
  v_provider := link.payload->'calendar'->>'provider';
  v_cal := link.payload->'calendar'->>'calendar_id';
  v_ext := link.payload->'calendar'->>'external_event_id';
  v_title := NULLIF(btrim(COALESCE(link.payload->'calendar'->>'title', '')), '');
  v_start := NULLIF(link.payload->'calendar'->>'start_date', '')::timestamptz;
  v_end := NULLIF(link.payload->'calendar'->>'end_date', '')::timestamptz;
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
  -- Deterministic dedupe (link + content): a repeated push of the same content is one
  -- outbox occurrence; the caller-supplied key is only a fallback salt for a first push.
  -- The sync_events row is the audited log record; retry/dead-letter is automation_event_outbox.
  INSERT INTO public.sync_events (system, direction, event_type, external_id,
    link_id, dedup_key, status, payload)
  VALUES ('calendar', 'outbound', 'push', v_ext, link.id,
          'push:' || link.id::text || ':' || md5(COALESCE(v_title,'') || '|' || COALESCE(v_start::text,'')
            || '|' || COALESCE(v_end::text,'') || '|' || COALESCE(v_ext,'')),
          'queued', jsonb_build_object('provider', v_provider, 'calendar_id', v_cal,
            'title', v_title, 'start', v_start, 'end', v_end,
            'outbox_key', 'push:' || link.id::text))
  ON CONFLICT (dedup_key) DO UPDATE SET status = 'queued', processed_at = NULL
  RETURNING * INTO ev;
  PERFORM public.calendar_outbox_enqueue('push:' || link.id::text, 'calendar_push',
    jsonb_build_object('link_id', link.id, 'event_id', ev.id, 'provider', v_provider));
  PERFORM public.ext_audit('calendar_event_outbound', 'calendar_event', ev.id::text, NULL,
    jsonb_build_object('provider', v_provider, 'external_event_id', v_ext),
    btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'provider', v_provider, 'calendar_id', v_cal,
    'external_event_id', v_ext, 'entity_type', link.entity_type, 'local_id', link.local_id,
    'title', v_title, 'start', v_start, 'end', v_end, 'status', ev.status);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_event_mark(p_event uuid, p_status text, p_note text, p_external_event_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev public.sync_events%ROWTYPE; v_ext text := NULLIF(btrim(COALESCE(p_external_event_id, '')), '');
BEGIN
  PERFORM public.calendar_require_write_or_job();  -- signed-in integration writer, or the signed calendar_sync job
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.sync_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event AND system = 'calendar' RETURNING * INTO ev;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      external_id = CASE WHEN v_ext IS NULL THEN external_id
        ELSE 'calendar:shared:' || md5((payload->'calendar'->>'provider') || ':' ||
               (payload->'calendar'->>'calendar_id') || ':' || v_ext) END,
      payload = CASE WHEN v_ext IS NULL THEN payload
        ELSE jsonb_set(payload, '{calendar,external_event_id}', to_jsonb(v_ext)) END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  IF ev.link_id IS NOT NULL THEN
    PERFORM public.calendar_outbox_mark('push:' || ev.link_id::text, p_status = 'sent', p_note);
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
  ev public.sync_events%ROWTYPE; link public.sync_links%ROWTYPE;
  v_status text := 'processed'; v_note text;
  v_start timestamptz := NULLIF(p_json->>'start', '')::timestamptz;
  v_end timestamptz := NULLIF(p_json->>'end', '')::timestamptz;
  v_link_start timestamptz; v_link_end timestamptz;
BEGIN
  PERFORM public.ext_require_enabled('calendar');
  PERFORM public.calendar_require_write_or_job();
  PERFORM public.calc_require_reason(p_reason);
  IF v_provider NOT IN ('google', 'outlook') OR v_cal = '' OR v_ext IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'provider, calendar_id and external_event_id are required.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id,
    dedup_key, payload)
  VALUES ('calendar', 'inbound', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'update'),
          v_ext, v_provider || ':' || v_cal || ':' || v_ext || ':' ||
            md5(COALESCE(p_json->>'external_version','') || '|' || COALESCE(p_json->>'start','')
              || '|' || COALESCE(p_json->>'end','') || '|' || COALESCE(p_json->>'title','')),
          jsonb_build_object('provider', v_provider, 'calendar_id', v_cal)
            || COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  SELECT * INTO link FROM public.sync_links
   WHERE system = 'calendar'
     AND external_id = 'calendar:shared:' || md5(v_provider || ':' || v_cal || ':' || v_ext)
   FOR UPDATE;
  IF NOT FOUND AND NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '') IS NOT NULL
     AND NULLIF(p_json->>'entity_type', '') IS NOT NULL
     AND public.calendar_local_exists(p_json->>'entity_type', btrim(p_json->>'local_id')) THEN
    INSERT INTO public.sync_links (system, entity_type, local_id, external_id, payload)
    VALUES ('calendar', p_json->>'entity_type', btrim(p_json->>'local_id'),
            'calendar:shared:' || md5(v_provider || ':' || v_cal || ':' || v_ext),
            jsonb_build_object('calendar', jsonb_build_object('scope', 'shared',
              'provider', v_provider, 'calendar_id', v_cal, 'external_event_id', v_ext,
              'title', COALESCE(p_json->>'title', ''),
              'start_date', v_start, 'end_date', v_end),
              'user', COALESCE(p_json->'payload', '{}'::jsonb)))
    ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
      external_id = CASE WHEN public.sync_links.payload->'calendar'->>'external_event_id' IS NULL
                         THEN EXCLUDED.external_id ELSE public.sync_links.external_id END,
      payload = CASE WHEN public.sync_links.payload->'calendar'->>'external_event_id' IS NULL
                     THEN jsonb_set(public.sync_links.payload,
                            '{calendar,external_event_id}', to_jsonb(v_ext))
                     ELSE public.sync_links.payload END,
      updated_at = now()
    RETURNING * INTO link;
  END IF;
  v_link_start := NULLIF(link.payload->'calendar'->>'start_date', '')::timestamptz;
  v_link_end := NULLIF(link.payload->'calendar'->>'end_date', '')::timestamptz;
  IF link.id IS NULL THEN
    v_note := 'unlinked: no calendar link for this event';
  ELSIF link.direction = 'outbound' THEN
    v_status := 'conflict';
    v_note := 'link is outbound only; the provider change needs a manual decision';
    UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
  ELSIF ((v_link_start IS NOT NULL AND v_start IS NOT NULL AND v_link_start <> v_start)
     OR (v_link_end IS NOT NULL AND v_end IS NOT NULL AND v_link_end <> v_end))
     AND COALESCE((SELECT config->>'conflict_policy' FROM public.ext_integration_settings
                    WHERE kind = 'calendar'), 'manual') <> 'external_wins' THEN
    IF COALESCE((SELECT config->>'conflict_policy' FROM public.ext_integration_settings
                  WHERE kind = 'calendar'), 'manual') = 'local_wins' THEN
      v_note := 'dates differ; the local date wins by the configured conflict policy';
    ELSE
      v_status := 'conflict';
      v_note := 'dates differ from the linked task; the link needs a manual decision';
      UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
    END IF;
  ELSE
    UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
      external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
      payload = jsonb_build_object('calendar',
          (payload->'calendar') || jsonb_build_object(
            'title', COALESCE(NULLIF(btrim(COALESCE(p_json->>'title', '')), ''),
                              payload->'calendar'->>'title', ''),
            'start_date', COALESCE(v_start, v_link_start),
            'end_date', COALESCE(v_end, v_link_end)),
          'user', COALESCE(payload->'user', '{}'::jsonb)
                  || COALESCE(p_json->'payload', '{}'::jsonb)),
      updated_at = now()
      WHERE id = link.id RETURNING * INTO link;
    -- Incoming is applied locally, not only recorded: a linked task takes the provider
    -- start date as its planned_date (the SLA due_date is never written).
    IF link.entity_type = 'task' AND v_start IS NOT NULL THEN
      UPDATE public.task_instances SET planned_date = v_start::date, updated_at = now()
       WHERE id::text = link.local_id;
    END IF;
    v_note := 'applied to link ' || link.id::text;
  END IF;
  UPDATE public.sync_events SET status = v_status, note = v_note, link_id = link.id,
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
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('google', 'outlook') OR btrim(COALESCE(p_calendar_id, '')) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'provider and calendar_id are required.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type,
    dedup_key, status, payload, note, processed_at)
  VALUES ('calendar', 'outbound', 'connection_test',
          'connection_test:' || gen_random_uuid()::text,
          CASE WHEN p_ok THEN 'sent' ELSE 'failed' END,
          jsonb_build_object('provider', p_provider, 'calendar_id', btrim(p_calendar_id),
            'enabled', COALESCE(p_enabled, false)),
          left(COALESCE(p_note, ''), 500), now())
  RETURNING * INTO ev;
  PERFORM public.ext_audit('calendar_test_record', 'calendar_event', ev.id::text, NULL,
    jsonb_build_object('provider', p_provider, 'ok', p_ok, 'enabled', COALESCE(p_enabled, false)),
    btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status);
END $$;

-- Data reset: KEEP. Calendar links/log are sync_links/sync_events rows (system 'calendar'),
-- already KEEP with the integration history by migration 4296; nothing calendar-specific to add.

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_require_write_or_job()', 'calendar_links_due(integer)',
      'calendar_link_json(sync_links)', 'calendar_local_exists(text,text)',
      'calendar_link_save(jsonb,text)', 'calendar_links_json()',
      'calendar_event_outbound(uuid,text,text)', 'calendar_event_mark(uuid,text,text,text)',
      'calendar_event_inbound(jsonb,text)', 'calendar_test_record(text,text,boolean,text,boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_require_write(),
    ext_audit(text, text, text, jsonb, jsonb, text), wf_err(text, jsonb) TO sham_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_links_due(integer),
      calendar_link_save(jsonb, text), calendar_links_json(),
      calendar_event_outbound(uuid, text, text), calendar_event_mark(uuid, text, text, text),
      calendar_event_inbound(jsonb, text),
      calendar_test_record(text, text, boolean, text, boolean, text)
      TO sham_app;
  END IF;
END $$;

-- Scheduled sync registration: seeded ON, so enabling Calendar is the only activation
-- step; an admin can still switch the loop off in Settings > Logs > Scheduler (calendar_sync).
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES ('calendar_sync', 'Calendar scheduled sync', 'مزامنة التقويم المجدولة', 'minutes', true)
ON CONFLICT (code) DO UPDATE SET is_active = true, cadence = 'minutes',
  label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_calendar_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_calendar',
          'tables', jsonb_build_array('sync_links', 'sync_events')),
        'External integration kind calendar (migration 9993).');

-- ===== union 2026-12-21: #3847 calendar_sync_admin content concatenated into the one 9993 (nothing dropped) =====

-- 9993_calendar_sync_admin: combined 2026-12-19 from 4259/9162/9350/9365/9471 in that order, nothing dropped.
-- Converges with #3884 external_integrations_calendar 9993 at union (contents concatenated into one 9993).

-- ===== one calendar system: no calendar.sync setting, no calendar_sync_apps secret
-- store and no second admin screen. The catalog kind 'calendar' (above) governs the
-- shared calendar and the per-person connections; its sealed envelope is the only
-- credential store and the environment is never read. =====

-- ===== former 9162_calendar_hardening =====
-- 9993: calendar sync hardening (findings P-M4 and P-M5 on the 4252 calendar sync; contract 0.15.9156).
--
-- P-M4 (OAuth state). The state was an HMAC of (user, provider, nonce): no expiry, no single use, no binding to the browser that started it.
-- Now the state is 32 random bytes; only its SHA-256 is stored (calendar_oauth_states), with the SHA-256 of a second random value that rides
-- in an HttpOnly cookie of the browser that started the flow (the binding). The callback takes the state once: it is marked used on the first
-- look, whatever the outcome, and it is good for 10 minutes. A state without the matching cookie, an expired one, a used one or an unknown
-- one all answer the same. No signing key is involved any more, so the context key is no longer used for this.
-- P-M5 (owner checks). calendar_link_upsert, calendar_link_delete, calendar_connection_mark, calendar_connection_tokens, calendar_sync_tasks
-- and calendar_links_json were SECURITY DEFINER and executable by sham_app with no owner check: any session that could reach the database
-- role could read another person's encrypted tokens or rewrite their links. Each now needs a signed-in actor (app_actor(); the sync worker
-- sets the owner's id before it touches a connection) and works only on that person's own connection and tasks.
-- Also fixed here, found while reading these functions for P-M5: calendar_sync_tasks joined t.task_definition_id and workflow_stages, which do not exist (the columns are task_instances.task_def_id and stage_definitions), so it failed on every call; calendar_connection_save had a local variable named `id`, like the column (an ambiguous
-- reference), and a callback for a first connection passed a fresh id that the function then refused as not found. A fresh id is now accepted
-- when no connection has it; an id that belongs to another person still answers not found.
-- New: one table (calendar_oauth_states), two functions (calendar_oauth_state_start, calendar_oauth_state_take). No permission key, no role,
-- no change to RLS. Both functions are granted to sham_app like the rest of the family; the table is not.

CREATE TABLE IF NOT EXISTS public.calendar_oauth_states (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'outlook')),
  binding_hash text NOT NULL CHECK (binding_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS calendar_oauth_states_user_idx ON public.calendar_oauth_states (user_id, created_at DESC);

ALTER TABLE public.calendar_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_oauth_states FORCE ROW LEVEL SECURITY;  -- no policy: closed to every non-owner role; only the definer functions below (BYPASSRLS owner) read or write it
REVOKE ALL ON public.calendar_oauth_states FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.calendar_oauth_states TO sham_definer;

-- Start of a connect flow: needs a signed-in actor. Keeps at most 5 open states per person.
CREATE OR REPLACE FUNCTION calendar_oauth_state_start(p_state_hash text, p_binding_hash text, p_provider text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('google', 'outlook') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/provider', 'invalid', 'google or outlook.')));
  END IF;
  IF p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' OR p_binding_hash IS NULL OR p_binding_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/state', 'invalid', 'A SHA-256 hex value.')));
  END IF;
  DELETE FROM public.calendar_oauth_states WHERE expires_at < clock_timestamp() - interval '1 day';
  DELETE FROM public.calendar_oauth_states
   WHERE user_id = me AND (used_at IS NOT NULL OR expires_at < clock_timestamp());
  DELETE FROM public.calendar_oauth_states
   WHERE user_id = me AND state_hash IN (SELECT s.state_hash FROM public.calendar_oauth_states s WHERE s.user_id = me ORDER BY s.created_at DESC OFFSET 4);
  INSERT INTO public.calendar_oauth_states (state_hash, user_id, provider, binding_hash, expires_at)
  VALUES (p_state_hash, me, p_provider, p_binding_hash, clock_timestamp() + interval '10 minutes');
END $$;

-- The public callback: no actor. Takes the state once. Answers the person and provider, or NULL (unknown, used, expired, wrong browser).
CREATE OR REPLACE FUNCTION calendar_oauth_state_take(p_state_hash text, p_binding_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.calendar_oauth_states%ROWTYPE;
BEGIN
  -- grant-gate: credential match. The state token is the proof: it is single-use, short-lived and bound to the
  -- browser (binding_hash); every mismatch answers NULL, so a wrong guess neither confirms nor changes anything.
  -- The OAuth callback is public by design (no actor, no job) - the door rule's credential-match form.

  IF p_state_hash IS NULL OR p_state_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  UPDATE public.calendar_oauth_states SET used_at = clock_timestamp()
   WHERE state_hash = p_state_hash AND used_at IS NULL RETURNING * INTO r;
  IF r.state_hash IS NULL THEN RETURN NULL; END IF;
  IF r.expires_at <= clock_timestamp() THEN RETURN NULL; END IF;
  IF p_binding_hash IS NULL OR r.binding_hash <> p_binding_hash THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('user_id', r.user_id, 'provider', r.provider);
END $$;

-- Create or update the caller's connection (4252 body; the variable is v_id, and a fresh id is accepted when no connection has it).
CREATE OR REPLACE FUNCTION calendar_connection_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); k text; v_id uuid; old public.calendar_connections%ROWTYPE; nw public.calendar_connections%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_item) LOOP
    IF k NOT IN ('id', 'provider', 'calendar_id', 'display_name', 'access_token_enc', 'refresh_token_enc', 'token_expires_at', 'sync_token', 'enabled') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || left(k, 40), 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  IF (p_item ->> 'provider') NOT IN ('google', 'outlook') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/provider', 'invalid', 'google or outlook.')));
  END IF;
  IF btrim(coalesce(p_item ->> 'calendar_id', '')) = '' OR char_length(p_item ->> 'calendar_id') > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/calendar_id', 'invalid', 'The calendar id of the provider.')));
  END IF;
  IF p_item ->> 'id' IS NOT NULL THEN
    IF (p_item ->> 'id') !~ '^[0-9a-fA-F-]{36}$' THEN PERFORM public.wf_err('not_found'); END IF;
    v_id := (p_item ->> 'id')::uuid;
    SELECT * INTO old FROM public.calendar_connections c WHERE c.id = v_id FOR UPDATE;
    IF old.id IS NOT NULL AND old.user_id <> me THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    v_id := gen_random_uuid();
  END IF;
  IF EXISTS (SELECT 1 FROM public.calendar_connections c
             WHERE c.user_id = me AND c.provider = p_item ->> 'provider' AND c.calendar_id = p_item ->> 'calendar_id' AND c.id <> v_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/calendar_id', 'invalid', 'This calendar is already connected.')));
  END IF;
  INSERT INTO public.calendar_connections (id, user_id, provider, calendar_id, display_name, access_token_enc, refresh_token_enc, token_expires_at, sync_token, enabled)
  VALUES (v_id, me, p_item ->> 'provider', p_item ->> 'calendar_id', left(coalesce(p_item ->> 'display_name', ''), 200),
    coalesce(p_item ->> 'access_token_enc', ''), coalesce(p_item ->> 'refresh_token_enc', ''),
    CASE WHEN p_item ? 'token_expires_at' THEN (p_item ->> 'token_expires_at')::timestamptz ELSE NULL END,
    CASE WHEN p_item ? 'sync_token' THEN p_item ->> 'sync_token' ELSE NULL END,
    coalesce((p_item ->> 'enabled')::boolean, false))
  ON CONFLICT (id) DO UPDATE SET display_name = CASE WHEN p_item ? 'display_name' THEN EXCLUDED.display_name ELSE calendar_connections.display_name END,
    access_token_enc = CASE WHEN EXCLUDED.access_token_enc <> '' THEN EXCLUDED.access_token_enc ELSE calendar_connections.access_token_enc END,
    refresh_token_enc = CASE WHEN EXCLUDED.refresh_token_enc <> '' THEN EXCLUDED.refresh_token_enc ELSE calendar_connections.refresh_token_enc END,
    token_expires_at = EXCLUDED.token_expires_at, sync_token = EXCLUDED.sync_token, enabled = EXCLUDED.enabled, updated_at = clock_timestamp()
    WHERE calendar_connections.user_id = me
  RETURNING * INTO nw;
  IF nw.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', nw.id, 'provider', nw.provider, 'calendar_id', nw.calendar_id, 'display_name', nw.display_name,
    'enabled', nw.enabled, 'last_sync_at', nw.last_sync_at, 'last_error', nw.last_error);
END $$;

-- The tokens of one of the caller's own connections (the sync worker runs as the owner). Not the caller's: NULL, as for a missing id.
CREATE OR REPLACE FUNCTION calendar_connection_tokens(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); c public.calendar_connections%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.calendar_connections x WHERE x.id = p_id AND x.user_id = me;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', c.id, 'user_id', c.user_id, 'provider', c.provider, 'calendar_id', c.calendar_id,
    'access_token_enc', c.access_token_enc, 'refresh_token_enc', c.refresh_token_enc, 'token_expires_at', c.token_expires_at,
    'sync_token', c.sync_token, 'enabled', c.enabled);
END $$;

-- The open tasks of the caller that the sync pushes. Another person's id is refused.
CREATE OR REPLACE FUNCTION calendar_sync_tasks(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL OR p_user_id IS DISTINCT FROM me THEN RAISE EXCEPTION 'not the signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'site_code', s.site_code, 'task_code', td.code, 'name_en', td.name_en, 'stage_code', st.code,
      'state', t.state, 'planned_date', t.planned_date, 'updated_at', t.updated_at)
      ORDER BY t.planned_date NULLS LAST, t.updated_at)
    FROM public.task_instances t
    JOIN public.sites s ON s.id = t.site_id
    JOIN public.task_definitions td ON td.id = t.task_def_id
    JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE t.ball_in_court_user_id = me AND t.state IN ('open', 'entry', 'in_review', 'in_approval')), '[]'::jsonb);
END $$;

-- The links of one of the caller's own connections (none for anyone else's), from the shared
-- sync_links table (system 'calendar', payload.calendar.scope 'user').
CREATE OR REPLACE FUNCTION calendar_links_json(p_connection_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'task_id', (l.payload->'calendar'->>'task_id')::uuid,
      'external_event_id', l.payload->'calendar'->>'external_event_id',
      'external_updated_at', NULLIF(l.payload->'calendar'->>'external_updated_at', '')::timestamptz,
      'local_updated_at', NULLIF(l.payload->'calendar'->>'local_updated_at', '')::timestamptz,
      'etag', l.payload->'calendar'->>'etag')
      ORDER BY l.updated_at)
    FROM public.sync_links l
    JOIN public.calendar_connections c
      ON c.id = (l.payload->'calendar'->>'connection_id')::uuid AND c.user_id = me
    WHERE l.system = 'calendar' AND l.payload->'calendar'->>'scope' = 'user'
      AND l.payload->'calendar'->>'connection_id' = p_connection_id::text), '[]'::jsonb);
END $$;

-- Writes a link on one of the caller's own connections, for one of the caller's own tasks. Anything else writes nothing and answers NULL.
CREATE OR REPLACE FUNCTION calendar_link_upsert(p_connection_id uuid, p_task_id uuid, p_external_event_id text, p_external_updated_at timestamptz, p_local_updated_at timestamptz, p_etag text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); v_link uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.calendar_connections c WHERE c.id = p_connection_id AND c.user_id = me)
     OR NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_task_id AND t.ball_in_court_user_id = me) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.sync_links (system, entity_type, local_id, external_id, direction, status, payload, created_by)
  VALUES ('calendar', 'task', p_connection_id::text || ':' || p_task_id::text,
    'calendar:user:' || md5(p_connection_id::text || ':' || p_external_event_id), 'two_way', 'synced',
    jsonb_build_object('calendar', jsonb_build_object('scope', 'user',
      'connection_id', p_connection_id, 'task_id', p_task_id,
      'external_event_id', p_external_event_id,
      'external_updated_at', p_external_updated_at, 'local_updated_at', p_local_updated_at,
      'etag', p_etag), 'user', '{}'::jsonb), me)
  ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
    external_id = EXCLUDED.external_id, payload = EXCLUDED.payload,
    status = 'synced', last_error = NULL, last_synced_at = clock_timestamp(),
    updated_at = clock_timestamp()
  RETURNING sync_links.id INTO v_link;
  RETURN v_link;
END $$;

CREATE OR REPLACE FUNCTION calendar_link_delete(p_connection_id uuid, p_task_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.sync_links l
   USING public.calendar_connections c
   WHERE l.system = 'calendar' AND l.payload->'calendar'->>'scope' = 'user'
     AND l.payload->'calendar'->>'connection_id' = p_connection_id::text
     AND l.payload->'calendar'->>'task_id' = p_task_id::text
     AND c.id = p_connection_id AND c.user_id = me;
END $$;

CREATE OR REPLACE FUNCTION calendar_connection_mark(p_id uuid, p_sync_token text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.calendar_connections SET sync_token = CASE WHEN p_sync_token IS NULL THEN sync_token ELSE p_sync_token END,
    last_sync_at = clock_timestamp(), last_error = left(p_error, 500), updated_at = clock_timestamp()
   WHERE id = p_id AND user_id = me;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_oauth_state_start(text,text,text)', 'calendar_oauth_state_take(text,text)', 'calendar_connection_save(jsonb)',
    'calendar_connection_tokens(uuid)', 'calendar_sync_tasks(uuid)', 'calendar_links_json(uuid)',
    'calendar_link_upsert(uuid,uuid,text,timestamptz,timestamptz,text)', 'calendar_link_delete(uuid,uuid)',
    'calendar_connection_mark(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_oauth_state_start(text, text, text), calendar_oauth_state_take(text, text) TO sham_app;
  END IF;
END $$;

-- The reset owner reads the calendar tables on a database reset: the connections and states
-- (SELECT, UPDATE; it re-points sequences and updated_at). The links are sync_links rows,
-- already granted to the reset owner by migration 4296.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.calendar_connections, public.calendar_oauth_states TO pmis_reset_owner;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_hardened', 'workflow', NULL,
        jsonb_build_object('migration', 9993, 'tables', jsonb_build_array('calendar_oauth_states')),
        'Calendar sync: single-use, expiring, browser-bound OAuth state and owner checks on the sync functions (migration 9993, contract 0.15.9156).');

-- ===== former 9350_calendar_oauth_states_reset_coverage =====
-- 9993_calendar_oauth_states_reset_coverage: data reset coverage for calendar_oauth_states (9993).
-- Mirror: db/sql/9993_calendar_oauth_states_reset_coverage.sql (kept identical).
-- calendar_oauth_states is KEEP (hashes of open connect flows, 10 minutes, single use; the reset never reads or wipes them). data_reset_plan() is an
-- accumulating function: patched in place and idempotently (0361 pattern), next to calendar_connections when 9347 has put it there, else next to contractor_rules.
-- No new table and no permission key. The application role gets no access.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''calendar_oauth_states''' IN def) = 0 THEN
    IF position('''calendar_connections''' IN def) > 0 THEN
      def := replace(def, '''calendar_connections''', '''calendar_connections'', ''calendar_oauth_states''');
    ELSIF position('''contractor_rules''' IN def) > 0 THEN
      def := replace(def, '''contractor_rules''', '''contractor_rules'', ''calendar_oauth_states''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the master data anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.calendar_oauth_states TO pmis_reset_owner;

-- ===== former 9365_calendar_enabled_connections_job_only =====
-- 9993_calendar_enabled_connections_job_only: calendar_enabled_connections() (4252) lists every enabled connection and its owner for the hourly sync worker.
-- Mirror: db/sql/9993_calendar_enabled_connections_job_only.sql (kept identical).
-- It only refused a signed-in actor, so any user-less session of the application role could call it. It now needs the signed job context of the sync worker
-- (app_ctx_get('job_name') = 'calendar_sync', set by app_begin; never a plain setting, which sham_app can change). Body otherwise as in 4252.
-- No table and no permission key. EXECUTE stays with sham_app; the owner is unchanged.

CREATE OR REPLACE FUNCTION calendar_enabled_connections() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id) ORDER BY c.created_at)
                   FROM public.calendar_connections c WHERE c.enabled), '[]'::jsonb);
END $$;

DO $$
BEGIN
  ALTER FUNCTION calendar_enabled_connections() OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION calendar_enabled_connections() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION calendar_enabled_connections() TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_enabled_connections() TO sham_app;
  END IF;
END $$;

-- ===== union repair: ONE calendar system (catalog kind 'calendar' governs the shared
-- calendar AND the per-person Google/Outlook connections; no calendar.sync setting, no
-- calendar_sync_apps secret store and no environment client is read any more), draft
-- connection test, full delete, and the sole automation_event_outbox for outbound work.
-- sync_events (system 'calendar') is the audited sync log/dedupe record, never a second queue. =====

CREATE OR REPLACE FUNCTION public.calendar_unified_public_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; cfg jsonb;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT enabled, config, secret_enc INTO r FROM public.ext_integration_settings WHERE kind = 'calendar';
  cfg := COALESCE(r.config, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', COALESCE(r.enabled, false) AND COALESCE((cfg->>'per_user_enabled')::boolean, false)
      AND NOT public.security_lock_active('disable_export'),
    'shared_enabled', COALESCE(r.enabled, false),
    'push', COALESCE(cfg->>'direction', 'two_way') <> 'inbound',
    'pull', COALESCE(cfg->>'direction', 'two_way') <> 'outbound',
    'pull_days', LEAST(GREATEST(COALESCE((cfg->>'pull_days')::int, 60), 1), 365),
    'poll_minutes', LEAST(GREATEST(COALESCE((cfg->>'sync_interval_minutes')::int, 60), 5), 1440),
    'google', COALESCE(cfg->>'google_client_id', '') <> '' AND COALESCE(r.secret_enc, '') <> '',
    'outlook', COALESCE(cfg->>'outlook_client_id', '') <> '' AND COALESCE(r.secret_enc, '') <> '');
END $$;

-- The sealed unified setting for the API only: signed calendar_sync job context with no
-- person, exactly like the former app getter; the secret leaves encrypted, never plain.
CREATE OR REPLACE FUNCTION public.calendar_unified_setting() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT enabled, config, secret_enc INTO r FROM public.ext_integration_settings WHERE kind = 'calendar';
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('enabled', r.enabled, 'config', COALESCE(r.config, '{}'::jsonb),
    'secret_enc', r.secret_enc);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_sync_public_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.calendar_unified_public_state()
$$;

CREATE OR REPLACE FUNCTION public.calendar_due_connections() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.calendar_unified_public_state();
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (st->>'enabled') <> 'true' THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'user_id', k.user_id) ORDER BY k.created_at)
                   FROM public.calendar_connections k
                   WHERE k.enabled AND (k.last_sync_at IS NULL
                     OR k.last_sync_at <= clock_timestamp() - make_interval(mins => (st->>'poll_minutes')::int))), '[]'::jsonb);
END $$;

-- Sole Outbox: every outbound calendar delivery (shared link push and per-person task
-- push/update/delete) is enqueued once in automation_event_outbox under a canonical
-- dedupe key; retry/backoff/dead-letter state lives only there.
CREATE OR REPLACE FUNCTION public.calendar_outbox_enqueue(p_key text, p_event text, p_subject jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_key text := 'calendar:' || left(btrim(COALESCE(p_key, '')), 220); v_status text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF btrim(COALESCE(p_key, '')) = '' OR COALESCE(p_event, '') !~ '^[a-z][a-z0-9_]{1,60}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A dedupe key and an event code are required.'));
  END IF;
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject)
  VALUES (v_key, 'calendar', p_event, COALESCE(p_subject, '{}'::jsonb))
  ON CONFLICT (dedupe_key) DO UPDATE SET
    status = CASE WHEN public.automation_event_outbox.status = 'dead' THEN 'pending'
                  ELSE public.automation_event_outbox.status END,
    available_at = CASE WHEN public.automation_event_outbox.status = 'dead' THEN now()
                        ELSE public.automation_event_outbox.available_at END,
    subject = EXCLUDED.subject, updated_at = now()
  RETURNING status INTO v_status;
  RETURN jsonb_build_object('dedupe_key', v_key, 'status', v_status);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_outbox_mark(p_key text, p_ok boolean, p_error text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_key text := 'calendar:' || left(btrim(COALESCE(p_key, '')), 220); o record;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.automation_event_outbox SET
    attempts = attempts + 1,
    status = CASE WHEN p_ok THEN 'done' WHEN attempts + 1 >= 5 THEN 'dead' ELSE 'pending' END,
    available_at = CASE WHEN p_ok OR attempts + 1 >= 5 THEN available_at
                        ELSE now() + make_interval(mins => LEAST(5 * (2 ^ attempts), 240)) END,
    last_error = CASE WHEN p_ok THEN NULL ELSE left(COALESCE(p_error, 'provider request failed'), 500) END,
    processed_at = CASE WHEN p_ok OR attempts + 1 >= 5 THEN now() ELSE processed_at END,
    updated_at = now()
  WHERE dedupe_key = v_key RETURNING status, attempts INTO o;
  RETURN jsonb_build_object('dedupe_key', v_key, 'status', o.status, 'attempts', o.attempts);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_outbox_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('dedupe_key', dedupe_key, 'event', event, 'subject', subject)
                     ORDER BY available_at)
    FROM (SELECT * FROM public.automation_event_outbox
           WHERE source = 'calendar' AND status = 'pending' AND available_at <= now()
           ORDER BY available_at LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)) due),
    '[]'::jsonb));
END $$;

-- Full delete: config, sealed secret, shared links/log, per-person connections and
-- tokens, OAuth states, the former app store/setting and pending outbox rows all go in
-- one audited transaction; nothing is left to revive.
CREATE OR REPLACE FUNCTION public.calendar_delete_all(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_links int; n_events int; n_conns int; n_outbox int;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.automation_event_outbox WHERE source = 'calendar';
  GET DIAGNOSTICS n_outbox = ROW_COUNT;
  DELETE FROM public.sync_events WHERE system = 'calendar';
  GET DIAGNOSTICS n_events = ROW_COUNT;
  DELETE FROM public.sync_links WHERE system = 'calendar';
  GET DIAGNOSTICS n_links = ROW_COUNT;
  DELETE FROM public.calendar_connections; GET DIAGNOSTICS n_conns = ROW_COUNT;
  DELETE FROM public.calendar_oauth_states;
  DELETE FROM public.settings WHERE key = 'calendar.sync';
  DELETE FROM public.ext_integration_settings WHERE kind = 'calendar';
  PERFORM public.ext_audit('calendar_delete_all', 'ext_integration', 'calendar', NULL,
    jsonb_build_object('links', n_links, 'events', n_events, 'connections', n_conns, 'outbox', n_outbox),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'kind', 'calendar', 'enabled', false,
    'has_secret', false, 'config', '{}'::jsonb, 'links', n_links, 'events', n_events,
    'connections', n_conns, 'outbox', n_outbox);
END $$;

-- A shared calendar link can never name a local row that does not exist, whichever door
-- writes it (per-person links name connection:task and are owner-checked by their doors).
CREATE OR REPLACE FUNCTION public.calendar_link_local_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.system = 'calendar' AND NEW.payload->'calendar'->>'scope' = 'shared'
     AND NOT public.calendar_local_exists(NEW.entity_type, NEW.local_id) THEN
    RAISE EXCEPTION 'calendar link names a local record that does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_sync_links_calendar_local_guard ON public.sync_links;
CREATE TRIGGER b_sync_links_calendar_local_guard
  BEFORE INSERT OR UPDATE OF system, entity_type, local_id
  ON public.sync_links FOR EACH ROW EXECUTE FUNCTION public.calendar_link_local_guard();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_unified_public_state()', 'calendar_unified_setting()',
      'calendar_sync_public_state()', 'calendar_due_connections()',
      'calendar_outbox_enqueue(text,text,jsonb)', 'calendar_outbox_mark(text,boolean,text)',
      'calendar_outbox_due(integer)', 'calendar_delete_all(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_unified_public_state(), calendar_unified_setting(),
      calendar_sync_public_state(), calendar_due_connections(),
      calendar_outbox_enqueue(text, text, jsonb), calendar_outbox_mark(text, boolean, text),
      calendar_outbox_due(integer), calendar_delete_all(text) TO sham_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.automation_event_outbox TO sham_definer;
END $$;
