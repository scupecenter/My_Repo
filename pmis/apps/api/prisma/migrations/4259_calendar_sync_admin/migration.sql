-- 4259: Calendar sync settings in the admin screen (FT-17 follow-up, contract 0.15.4259), on top of 4252.
--
-- WHAT. 4252 reads the Google/Outlook client from the server environment only. This migration lets an administrator switch the sync on or off and
-- enter the provider client in Settings (SLA and time, Calendar), and gives the worker its poll interval and the push/pull switches.
--   * Setting `calendar.sync` {enabled false, poll_minutes 60, push true, pull true, pull_days 60} in the existing `settings` table (a data row, no new
--     table). Changed only by admin_set_calendar_sync: the existing admin.settings check, a reason, an audit row, an If-Match version.
--   * calendar_sync_apps: the OAuth client id and the ENCRYPTED client secret of each provider (AES-256-GCM made by the API, authenticated data
--     `app:<provider>`). The only new table. Definer only: RLS enabled and forced, no policy, REVOKE ALL from PUBLIC and pmis_app (app_grants.sql).
--     The secret is never returned by any function except calendar_sync_app_get, which the API alone uses (it holds the key); it is never audited.
--   * The environment client of 4252 stays as the fallback when no client is stored for a provider.
-- No new permission key, no role, no change to any existing table, function or grant. The sync stays OFF until an administrator turns it on.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('calendar.sync', '{"enabled": false, "poll_minutes": 60, "push": true, "pull": true, "pull_days": 60}'::jsonb,
        'Two-way calendar sync with Google and Outlook (4259): off by default. Changed only through admin_set_calendar_sync.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.calendar_sync_apps (
  provider          text PRIMARY KEY CHECK (provider IN ('google', 'outlook')),
  client_id         text NOT NULL CHECK (char_length(btrim(client_id)) BETWEEN 3 AND 300),
  client_secret_enc text NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by        uuid
);
ALTER TABLE public.calendar_sync_apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_sync_apps FORCE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_sync_apps OWNER TO pmis_definer;
REVOKE ALL ON public.calendar_sync_apps FROM PUBLIC;

CREATE OR REPLACE FUNCTION calendar_sync_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- door rule: a signed-in actor, or the signed calendar_sync job (calendar_due_connections runs with no actor)
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'calendar sync settings: sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN '{"enabled": false, "poll_minutes": 60, "push": true, "pull": true, "pull_days": 60}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'calendar.sync'), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION calendar_sync_state_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; c jsonb := public.calendar_sync_cfg();
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);  -- door rule: the admin state (OAuth client ids, lock) is for a System Admin, proved in the body
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'calendar.sync';
  RETURN jsonb_build_object(
    'enabled', (c ->> 'enabled') = 'true',
    'locked', public.security_lock_active('disable_export'),
    'poll_minutes', (c ->> 'poll_minutes')::int, 'push', (c ->> 'push') = 'true', 'pull', (c ->> 'pull') = 'true', 'pull_days', (c ->> 'pull_days')::int,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'apps', jsonb_build_array(
      jsonb_build_object('provider', 'google', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'google'),
        'client_id', (SELECT client_id FROM public.calendar_sync_apps WHERE provider = 'google')),
      jsonb_build_object('provider', 'outlook', 'configured', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'outlook'),
        'client_id', (SELECT client_id FROM public.calendar_sync_apps WHERE provider = 'outlook'))));
END $$;

CREATE OR REPLACE FUNCTION admin_calendar_sync_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN public.calendar_sync_state_json();
END $$;

CREATE OR REPLACE FUNCTION admin_set_calendar_sync(p_enabled boolean, p_poll_minutes integer, p_push boolean, p_pull boolean, p_pull_days integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL OR p_push IS NULL OR p_pull IS NULL OR p_poll_minutes IS NULL OR p_poll_minutes NOT BETWEEN 5 AND 1440 OR p_pull_days IS NULL OR p_pull_days NOT BETWEEN 1 AND 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/poll_minutes', 'out_of_range', 'Poll 5 to 1440 minutes, pull 1 to 365 days.'))));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('calendar.sync', '{"enabled": false, "poll_minutes": 60, "push": true, "pull": true, "pull_days": 60}'::jsonb, 'Two-way calendar sync (4259).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'calendar.sync' FOR UPDATE;
  cur := public.calendar_sync_state_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.calendar_sync_cfg();
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'poll_minutes', p_poll_minutes, 'push', p_push, 'pull', p_pull, 'pull_days', p_pull_days),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'calendar.sync';
  after := public.calendar_sync_cfg();
  PERFORM public.log_audit_write('calendar_sync_update', 'setting', 'calendar.sync', before, after, btrim(p_reason));
  RETURN public.calendar_sync_state_json();
END $$;

-- p_secret_enc is made by the API (AES-256-GCM). It is never returned and never written to the audit row.
CREATE OR REPLACE FUNCTION admin_set_calendar_sync_app(p_provider text, p_client_id text, p_secret_enc text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE had boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider IS NULL OR p_provider NOT IN ('google', 'outlook') OR p_client_id IS NULL OR char_length(btrim(p_client_id)) < 3 OR p_secret_enc IS NULL OR p_secret_enc = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/client_id', 'required', 'A client id and a client secret.'))));
  END IF;
  had := EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = p_provider);
  INSERT INTO public.calendar_sync_apps (provider, client_id, client_secret_enc, updated_at, updated_by)
  VALUES (p_provider, btrim(p_client_id), p_secret_enc, clock_timestamp(), public.app_actor())
  ON CONFLICT (provider) DO UPDATE SET client_id = EXCLUDED.client_id, client_secret_enc = EXCLUDED.client_secret_enc, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  PERFORM public.log_audit_write('calendar_sync_app_save', 'calendar_sync_app', p_provider, jsonb_build_object('configured', had), jsonb_build_object('configured', true, 'client_id', btrim(p_client_id)), btrim(p_reason));
  RETURN public.calendar_sync_state_json();
END $$;

-- What any signed-in person may know: whether the sync is on and which providers have a client stored here (the API adds the environment fallback).
CREATE OR REPLACE FUNCTION calendar_sync_public_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'enabled', (public.calendar_sync_cfg() ->> 'enabled') = 'true' AND NOT public.security_lock_active('disable_export'),
    'push', (public.calendar_sync_cfg() ->> 'push') = 'true', 'pull', (public.calendar_sync_cfg() ->> 'pull') = 'true', 'pull_days', (public.calendar_sync_cfg() ->> 'pull_days')::int,
    'google', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'google'),
    'outlook', EXISTS (SELECT 1 FROM public.calendar_sync_apps WHERE provider = 'outlook'));
END $$;

-- The stored client of one provider, for the API only (it holds the key): the secret comes back encrypted. NULL when none is stored.
-- Internal (job) context only: it refuses every signed-in session, an administrator included, so the encrypted secret never reaches a user session, and it needs the
-- signed job context of the sync worker (app_ctx_get('job_name') = 'calendar_sync', set by app_begin, as 9365 does for calendar_enabled_connections): a user-less
-- session of the application role without that context is refused too.
CREATE OR REPLACE FUNCTION calendar_sync_app_get(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.calendar_sync_apps;
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.calendar_sync_apps WHERE provider = p_provider;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('client_id', r.client_id, 'client_secret_enc', r.client_secret_enc);
END $$;

-- The connections the hourly worker may sync now: the sync is on, the export lock is off, and the last run is older than the poll interval.
CREATE OR REPLACE FUNCTION calendar_due_connections() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.calendar_sync_cfg();
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'enabled') <> 'true' OR public.security_lock_active('disable_export') THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'user_id', k.user_id) ORDER BY k.created_at)
                   FROM public.calendar_connections k
                   WHERE k.enabled AND (k.last_sync_at IS NULL OR k.last_sync_at <= clock_timestamp() - make_interval(mins => (c ->> 'poll_minutes')::int))), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_sync_cfg()', 'calendar_sync_state_json()', 'admin_calendar_sync_state()',
    'admin_set_calendar_sync(boolean,integer,boolean,boolean,integer,text,integer)', 'admin_set_calendar_sync_app(text,text,text,text)',
    'calendar_sync_public_state()', 'calendar_sync_app_get(text)', 'calendar_due_connections()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_calendar_sync_state(), admin_set_calendar_sync(boolean, integer, boolean, boolean, integer, text, integer),
      admin_set_calendar_sync_app(text, text, text, text), calendar_sync_public_state(), calendar_sync_app_get(text), calendar_due_connections() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('calendar_sync_admin_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4259, 'tables', jsonb_build_array('calendar_sync_apps')),
        'Calendar sync settings and provider client in the admin screen (migration 4259, contract 0.15.4259).');
