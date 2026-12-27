-- 4252: Two-way Google/Outlook calendar sync (FT-17, contract 0.15.4252): task dates change in either place.
--
-- WHAT. The calendar today is one-way out only (the personal ICS feed). This migration adds the sync state: one connection per person per
-- provider (Google Calendar, Outlook Calendar) holding the OAuth tokens. The link per (connection, task)
-- holding the external event id and the last-seen stamps lives in the one shared sync_links table
-- (system 'calendar', payload.calendar.scope 'user'; migration 4296/9993) - no parallel link table.
-- WHICH DATE. The synced field is the task's `planned_date` — the user-editable date (wf_save_entry). The SLA `due_date` is derived by the
-- SLA engine and is never written by the sync. A task with no planned date has no event; clearing the planned date deletes the event.
-- CONFLICT RULE. Last-writer-wins per side, guarded by the stamps: an external change applies only when the task is untouched since the last
-- sync, and a local change pushes only when the event is untouched since the last sync. When both changed, the system (local) value wins and
-- the conflict is recorded on the connection (last_error) — the external value is never silently overwritten, and the next run pushes the
-- local value out. Events the sync did not create (no pmis_task_id marker) are never read, changed or deleted.
-- TOKENS. Access and refresh tokens are stored encrypted with the existing key (AES-256-GCM, the connection id is the authenticated data,
-- the outbound-destination pattern) and are never returned by the list. The OAuth client id/secret come from the environment only
-- (config.ts: GOOGLE_CALENDAR_* / OUTLOOK_CALENDAR_* / CALENDAR_REDIRECT_URI); without them no connection can be created.
-- Additive: one table, seven functions, no change to any existing table or function, no permission key, no role. (The SMS/calendar
-- connectors gap, families §2 CON-2 / carrier PR #2817, is referenced, not duplicated: this is the task-date sync, not the SMS connector.)

CREATE TABLE IF NOT EXISTS public.calendar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'outlook')),
  calendar_id text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  access_token_enc text NOT NULL DEFAULT '',
  refresh_token_enc text NOT NULL DEFAULT '',
  token_expires_at timestamptz,
  sync_token text,
  enabled boolean NOT NULL DEFAULT false,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (user_id, provider, calendar_id)
);

REVOKE ALL ON public.calendar_connections FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.calendar_connections TO pmis_definer;

-- Row-level security from the start (deny by default): enabled and forced, no policy for the application role. The tables are read and
-- written only by the SECURITY DEFINER doors below (owner pmis_definer, BYPASSRLS), so nothing a person can do changes.
ALTER TABLE public.calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_connections FORCE ROW LEVEL SECURITY;

-- The connections of the caller (tokens never returned).
CREATE OR REPLACE FUNCTION calendar_connections_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'provider', c.provider, 'calendar_id', c.calendar_id, 'display_name', c.display_name,
      'enabled', c.enabled, 'last_sync_at', c.last_sync_at, 'last_error', c.last_error, 'created_at', c.created_at)
      ORDER BY c.provider, c.calendar_id) FROM public.calendar_connections c WHERE c.user_id = me), '[]'::jsonb));
END $$;

-- Creates or updates the caller's connection (the OAuth callback writes the tokens; a plain save keeps the stored ones when none are sent).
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
    SELECT * INTO old FROM public.calendar_connections c WHERE c.id = v_id AND c.user_id = me FOR UPDATE;
    IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    v_id := gen_random_uuid();
  END IF;
  IF EXISTS (SELECT 1 FROM public.calendar_connections
             WHERE user_id = me AND provider = p_item ->> 'provider' AND calendar_id = p_item ->> 'calendar_id' AND calendar_connections.id <> v_id) THEN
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
  RETURNING * INTO nw;
  RETURN jsonb_build_object('id', nw.id, 'provider', nw.provider, 'calendar_id', nw.calendar_id, 'display_name', nw.display_name,
    'enabled', nw.enabled, 'last_sync_at', nw.last_sync_at, 'last_error', nw.last_error);
END $$;

CREATE OR REPLACE FUNCTION calendar_connection_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.calendar_connections%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO old FROM public.calendar_connections WHERE id = p_id AND user_id = me FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.sync_links WHERE system = 'calendar'
    AND payload->'calendar'->>'scope' = 'user'
    AND payload->'calendar'->>'connection_id' = p_id::text;
  DELETE FROM public.calendar_connections WHERE id = p_id;
  RETURN public.calendar_connections_json();
END $$;

-- The tokens of one connection, for the sync worker only (the API calls this, as outbound_claim does; never exposed by an endpoint).
CREATE OR REPLACE FUNCTION calendar_connection_tokens(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_c public.calendar_connections%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.calendar_connections k WHERE k.id = p_id;
  IF v_c.id IS NULL THEN RETURN NULL; END IF;
  -- guard: the sync worker (no actor) or the connection's own owner only (the worker and sync-now both open the owner's context)
  IF public.app_actor() IS NOT NULL AND public.app_actor() IS DISTINCT FROM v_c.user_id THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('id', v_c.id, 'user_id', v_c.user_id, 'provider', v_c.provider, 'calendar_id', v_c.calendar_id,
    'access_token_enc', v_c.access_token_enc, 'refresh_token_enc', v_c.refresh_token_enc, 'token_expires_at', v_c.token_expires_at,
    'sync_token', v_c.sync_token, 'enabled', v_c.enabled);
END $$;

-- The open tasks of one person that the sync pushes: ball in their court, planned date or none, with the stamps the conflict rule reads.
CREATE OR REPLACE FUNCTION calendar_sync_tasks(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- guard: the sync worker (no actor) or the owner only (the worker and sync-now both open the owner's context)
  IF public.app_actor() IS NOT NULL AND public.app_actor() IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'site_code', s.site_code, 'task_code', td.code, 'name_en', td.name_en, 'stage_code', st.code,
      'state', t.state, 'planned_date', t.planned_date, 'updated_at', t.updated_at)
      ORDER BY t.planned_date NULLS LAST, t.updated_at)
    FROM public.task_instances t
    JOIN public.sites s ON s.id = t.site_id
    JOIN public.task_definitions td ON td.id = t.task_def_id
    JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE t.ball_in_court_user_id = p_user_id AND t.state IN ('open', 'entry', 'in_review', 'in_approval')), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION calendar_links_json(p_connection_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- guard: the sync worker (no actor) or the owner only (the worker and sync-now both open the owner's context)
  IF public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.calendar_connections k WHERE k.id = p_connection_id AND k.user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'task_id', (l.payload->'calendar'->>'task_id')::uuid,
      'external_event_id', l.payload->'calendar'->>'external_event_id',
      'external_updated_at', NULLIF(l.payload->'calendar'->>'external_updated_at', '')::timestamptz,
      'local_updated_at', NULLIF(l.payload->'calendar'->>'local_updated_at', '')::timestamptz,
      'etag', l.payload->'calendar'->>'etag')
      ORDER BY l.updated_at)
    FROM public.sync_links l
    WHERE l.system = 'calendar' AND l.payload->'calendar'->>'scope' = 'user'
      AND l.payload->'calendar'->>'connection_id' = p_connection_id::text), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION calendar_link_upsert(p_connection_id uuid, p_task_id uuid, p_external_event_id text, p_external_updated_at timestamptz, p_local_updated_at timestamptz, p_etag text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_link uuid;
BEGIN
  -- guard: the sync worker (no actor) or the connection's own owner only (the worker and sync-now both open the owner's context)
  IF public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.calendar_connections k WHERE k.id = p_connection_id AND k.user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.sync_links (system, entity_type, local_id, external_id, direction, status, payload)
  VALUES ('calendar', 'task', p_connection_id::text || ':' || p_task_id::text,
    'calendar:user:' || md5(p_connection_id::text || ':' || p_external_event_id), 'two_way', 'synced',
    jsonb_build_object('calendar', jsonb_build_object('scope', 'user',
      'connection_id', p_connection_id, 'task_id', p_task_id,
      'external_event_id', p_external_event_id,
      'external_updated_at', p_external_updated_at, 'local_updated_at', p_local_updated_at,
      'etag', p_etag), 'user', '{}'::jsonb))
  ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
    external_id = EXCLUDED.external_id, payload = EXCLUDED.payload,
    status = 'synced', last_error = NULL, last_synced_at = clock_timestamp(),
    updated_at = clock_timestamp()
  RETURNING sync_links.id INTO v_link;
  RETURN v_link;
END $$;

CREATE OR REPLACE FUNCTION calendar_link_delete(p_connection_id uuid, p_task_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- guard: the sync worker (no actor) or the connection's own owner only (the worker and sync-now both open the owner's context)
  IF public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.calendar_connections k WHERE k.id = p_connection_id AND k.user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.sync_links WHERE system = 'calendar'
    AND payload->'calendar'->>'scope' = 'user'
    AND payload->'calendar'->>'connection_id' = p_connection_id::text
    AND payload->'calendar'->>'task_id' = p_task_id::text;
END $$;

CREATE OR REPLACE FUNCTION calendar_connection_mark(p_id uuid, p_sync_token text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- guard: the sync worker (no actor) or the connection's own owner only (the worker and sync-now both open the owner's context)
  IF public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.calendar_connections k WHERE k.id = p_id AND k.user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.calendar_connections SET sync_token = CASE WHEN p_sync_token IS NULL THEN sync_token ELSE p_sync_token END,
    last_sync_at = clock_timestamp(), last_error = left(p_error, 500), updated_at = clock_timestamp() WHERE id = p_id;
END $$;

-- The enabled connections, for the hourly sync worker only (no signed-in actor, as export_schedules_due_unattended).
CREATE OR REPLACE FUNCTION calendar_enabled_connections() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id) ORDER BY c.created_at)
                   FROM public.calendar_connections c WHERE c.enabled), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_connections_json()', 'calendar_connection_save(jsonb)', 'calendar_connection_delete(uuid)',
    'calendar_connection_tokens(uuid)', 'calendar_sync_tasks(uuid)', 'calendar_links_json(uuid)',
    'calendar_link_upsert(uuid,uuid,text,timestamptz,timestamptz,text)', 'calendar_link_delete(uuid,uuid)',
    'calendar_connection_mark(uuid,text,text)', 'calendar_enabled_connections()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_connections_json(), calendar_connection_save(jsonb), calendar_connection_delete(uuid),
      calendar_connection_tokens(uuid), calendar_sync_tasks(uuid), calendar_links_json(uuid),
      calendar_link_upsert(uuid, uuid, text, timestamptz, timestamptz, text), calendar_link_delete(uuid, uuid),
      calendar_connection_mark(uuid, text, text), calendar_enabled_connections() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4252, 'tables', jsonb_build_array('calendar_connections', 'sync_links')),
        'Two-way Google/Outlook calendar sync for task planned dates (migration 4252, contract 0.15.4252).');
