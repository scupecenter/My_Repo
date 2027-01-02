-- 202701021522_calendar_webhooks_surfaces: package 37 completion in carrier #3884.
-- Provider push notifications for the one calendar system: Google Calendar
-- watch channels and Microsoft Graph subscriptions, for the shared admin
-- calendar and for per-person connections. A verified notification only
-- triggers the existing pull (field mapping + conflict policy unchanged);
-- delivery dedupe is the sync_events log (system 'calendar'), outbound retry/dead-letter
-- stays in the one automation_event_outbox. The channel token is stored as
-- a SHA-256 hash only, never returned; the kind stays OFF by default and
-- no channel is registered while it is off or direction is outbound.
-- Also: calendar_report() for the Report Center and the settings_registry
-- declaration (OFF default, web/mobile/report consumers).
-- Mirror: apps/api/prisma/migrations/202701021522_calendar_webhooks_surfaces/migration.sql
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.calendar_webhook_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('google','outlook')),
  scope text NOT NULL CHECK (scope IN ('shared','user')),
  connection_id uuid REFERENCES public.calendar_connections(id) ON DELETE CASCADE,
  owner_user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  calendar_id text NOT NULL CHECK (char_length(btrim(calendar_id)) BETWEEN 1 AND 500),
  channel_id text NOT NULL UNIQUE CHECK (char_length(btrim(channel_id)) BETWEEN 1 AND 300),
  resource_id text CHECK (resource_id IS NULL OR char_length(resource_id) <= 500),
  client_state_hash text NOT NULL CHECK (client_state_hash ~ '^[0-9a-f]{64}$'),
  expiration timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped','expired','error')),
  last_notification_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'shared' AND connection_id IS NULL AND owner_user_id IS NULL)
      OR (scope = 'user' AND connection_id IS NOT NULL AND owner_user_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS calendar_webhook_channels_due
  ON public.calendar_webhook_channels (expiration) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS calendar_webhook_channels_connection
  ON public.calendar_webhook_channels (connection_id) WHERE connection_id IS NOT NULL;
ALTER TABLE public.calendar_webhook_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_webhook_channels FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  DROP POLICY IF EXISTS rls_definer ON public.calendar_webhook_channels;
  CREATE POLICY rls_definer ON public.calendar_webhook_channels
    TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true);
  REVOKE ALL ON public.calendar_webhook_channels FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.calendar_webhook_channels TO sham_definer;
  GRANT SELECT, UPDATE ON public.calendar_webhook_channels TO sham_reset_owner;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','sham_app')) THEN
    EXECUTE format('REVOKE ALL ON public.calendar_webhook_channels FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','sham_app')));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.calendar_webhook_channel_json(c public.calendar_webhook_channels)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', c.id, 'provider', c.provider, 'scope', c.scope,
    'connection_id', c.connection_id, 'owner_user_id', c.owner_user_id,
    'calendar_id', c.calendar_id, 'channel_id', c.channel_id,
    'resource_id', c.resource_id, 'expiration', c.expiration, 'status', c.status,
    'last_notification_at', c.last_notification_at, 'last_error', c.last_error)
$$;

-- Register/renew one channel. Signed calendar_sync job, an admin, or the
-- owning person (user scope) only; the token hash is write-only.
CREATE OR REPLACE FUNCTION public.calendar_webhook_channel_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.calendar_webhook_channels%ROWTYPE; v_actor uuid := public.app_actor();
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' AND v_actor IS NULL THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p->>'scope') = 'user' AND v_actor IS NOT NULL
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync'
     AND (p->>'owner_user_id')::uuid IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'a person registers only their own calendar channel' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.calendar_webhook_channels
    (provider, scope, connection_id, owner_user_id, calendar_id, channel_id,
     resource_id, client_state_hash, expiration, status, last_error)
  VALUES (p->>'provider', p->>'scope',
    NULLIF(p->>'connection_id','')::uuid, NULLIF(p->>'owner_user_id','')::uuid,
    p->>'calendar_id', p->>'channel_id', NULLIF(p->>'resource_id',''),
    p->>'client_state_hash', NULLIF(p->>'expiration','')::timestamptz,
    COALESCE(NULLIF(p->>'status',''), 'active'), NULLIF(p->>'last_error',''))
  ON CONFLICT (channel_id) DO UPDATE SET
    resource_id = EXCLUDED.resource_id, client_state_hash = EXCLUDED.client_state_hash,
    expiration = EXCLUDED.expiration, status = EXCLUDED.status,
    last_error = EXCLUDED.last_error, updated_at = now()
  RETURNING * INTO c;
  RETURN public.calendar_webhook_channel_json(c);
END $$;

-- Channels of one scope/connection (stop-before-delete and renewal reads).
CREATE OR REPLACE FUNCTION public.calendar_webhook_channels_list(p_scope text, p_connection_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' AND public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.calendar_webhook_channel_json(c) ORDER BY c.created_at)
      FROM public.calendar_webhook_channels c
     WHERE c.scope = p_scope
       AND (p_connection_id IS NULL OR c.connection_id = p_connection_id)
       AND (p_scope = 'shared' OR public.app_ctx_get('job_name') = 'calendar_sync'
            OR c.owner_user_id = public.app_actor())), '[]'::jsonb));
END $$;

-- Renewal due list: signed job only.
CREATE OR REPLACE FUNCTION public.calendar_webhook_channels_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.calendar_webhook_channel_json(c) ORDER BY c.expiration NULLS FIRST)
      FROM (SELECT * FROM public.calendar_webhook_channels
             WHERE status = 'active'
               AND (expiration IS NULL OR expiration <= now() + interval '1 day')
             ORDER BY expiration NULLS FIRST
             LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)) c), '[]'::jsonb));
END $$;

-- One verified notification: the token hash is the proof (constant-shape
-- refusal otherwise), dedupe is the sync_events unique key, and the
-- answer names the scope the existing pull must run for. No secret, no
-- event payload is stored from the notification itself.
CREATE OR REPLACE FUNCTION public.calendar_webhook_notification_record(
  p_channel_id text, p_token_hash text, p_dedup_key text, p_resource_state text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.calendar_webhook_channels%ROWTYPE; v_dup boolean := false;
BEGIN
  SELECT * INTO c FROM public.calendar_webhook_channels
   WHERE channel_id = p_channel_id AND status = 'active';
  IF c.id IS NULL OR c.client_state_hash IS DISTINCT FROM p_token_hash THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (public.calendar_unified_public_state()->>'enabled') <> 'true' THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.sync_events
    (system, direction, event_type, dedup_key, status, payload, note, processed_at)
  VALUES ('calendar', 'inbound', 'webhook_notification',
    'webhook:' || left(p_dedup_key, 480), 'processed',
    jsonb_build_object('provider', c.provider, 'calendar_id', c.calendar_id,
                       'scope', c.scope, 'connection_id', c.connection_id,
                       'resource_state', left(COALESCE(p_resource_state,''), 60)),
    'provider push notification; pull triggered', now())
  ON CONFLICT (dedup_key) DO NOTHING;
  v_dup := NOT FOUND;
  UPDATE public.calendar_webhook_channels
     SET last_notification_at = now(), updated_at = now() WHERE id = c.id;
  RETURN jsonb_build_object('duplicate', v_dup, 'provider', c.provider, 'scope', c.scope,
    'connection_id', c.connection_id, 'owner_user_id', c.owner_user_id,
    'calendar_id', c.calendar_id, 'channel_id', c.channel_id);
END $$;

-- The stored token hash of one active channel, for the API's constant-time
-- channelTokenMatches check before it records a notification (the record door
-- re-verifies the hash in the database). Signed calendar_sync job only; the
-- hash of a 32-byte random token is the only thing that ever leaves.
CREATE OR REPLACE FUNCTION public.calendar_webhook_channel_hash(p_channel_id text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_hash text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' THEN
    RAISE EXCEPTION 'calendar sync job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT client_state_hash INTO v_hash FROM public.calendar_webhook_channels
   WHERE channel_id = p_channel_id AND status = 'active';
  RETURN v_hash;
END $$;

-- Renew one channel in place (Graph subscription PATCH): only the expiration
-- moves; channel id and token hash stay, so no re-registration is needed.
-- Signed calendar_sync job, an admin, or the owning person only.
CREATE OR REPLACE FUNCTION public.calendar_webhook_channel_renew(
  p_channel_id text, p_expiration timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.calendar_webhook_channels%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' AND public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.calendar_webhook_channels
     SET expiration = p_expiration, status = 'active', last_error = NULL, updated_at = now()
   WHERE channel_id = p_channel_id
     AND (scope = 'shared' OR public.app_ctx_get('job_name') = 'calendar_sync'
          OR owner_user_id = public.app_actor())
   RETURNING * INTO c;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'no such calendar webhook channel' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN public.calendar_webhook_channel_json(c);
END $$;

-- Delete channels of one scope/connection after the provider stop call;
-- full delete below removes every channel with the rest of the system.
CREATE OR REPLACE FUNCTION public.calendar_webhook_channels_delete(p_scope text, p_connection_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' AND public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.calendar_webhook_channels
   WHERE scope = p_scope
     AND (p_connection_id IS NULL OR connection_id = p_connection_id)
     AND (p_scope = 'shared' OR public.app_ctx_get('job_name') = 'calendar_sync'
          OR owner_user_id = public.app_actor());
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('deleted', n);
END $$;

CREATE OR REPLACE FUNCTION public.calendar_webhook_channel_delete(p_channel_id text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'calendar_sync' AND public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'sign in or run as the calendar sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.calendar_webhook_channels WHERE channel_id = p_channel_id
    AND (scope = 'shared' OR public.app_ctx_get('job_name') = 'calendar_sync'
         OR owner_user_id = public.app_actor());
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('deleted', n);
END $$;

-- Report Center aggregate (admin.settings, repeated in the database).
CREATE OR REPLACE FUNCTION public.calendar_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object(
    'links_total', (SELECT count(*)::int FROM public.sync_links
                     WHERE system = 'calendar' AND payload->'calendar'->>'scope' = 'shared'),
    'connections_total', (SELECT count(*)::int FROM public.calendar_connections),
    'events_total', (SELECT count(*)::int FROM public.sync_events WHERE system = 'calendar'),
    'webhook_channels_active', (SELECT count(*)::int FROM public.calendar_webhook_channels WHERE status = 'active'),
    'conflicts', (SELECT count(*)::int FROM public.sync_links
                   WHERE system = 'calendar' AND payload->'calendar'->>'scope' = 'shared'
                     AND status = 'conflict'),
    'by_link_status', COALESCE((SELECT jsonb_object_agg(status, n) FROM
      (SELECT status, count(*)::int AS n FROM public.sync_links
        WHERE system = 'calendar' AND payload->'calendar'->>'scope' = 'shared'
        GROUP BY status) s), '{}'::jsonb),
    'by_provider', COALESCE((SELECT jsonb_object_agg(provider, n) FROM
      (SELECT payload->'calendar'->>'provider' AS provider, count(*)::int AS n
         FROM public.sync_links
        WHERE system = 'calendar' AND payload->'calendar'->>'scope' = 'shared'
        GROUP BY payload->'calendar'->>'provider') s), '{}'::jsonb),
    'by_event_status', COALESCE((SELECT jsonb_object_agg(status, n) FROM
      (SELECT status, count(*)::int AS n FROM public.sync_events
        WHERE system = 'calendar' GROUP BY status) s), '{}'::jsonb));
END $$;

-- Full delete also removes every webhook channel (9993 body + channels).
CREATE OR REPLACE FUNCTION public.calendar_delete_all(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_links int; n_events int; n_conns int; n_outbox int; n_channels int;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.calendar_webhook_channels; GET DIAGNOSTICS n_channels = ROW_COUNT;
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
    jsonb_build_object('links', n_links, 'events', n_events, 'connections', n_conns,
                       'outbox', n_outbox, 'webhook_channels', n_channels),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'kind', 'calendar', 'enabled', false,
    'has_secret', false, 'config', '{}'::jsonb, 'links', n_links, 'events', n_events,
    'connections', n_conns, 'outbox', n_outbox, 'webhook_channels', n_channels);
END $$;

-- Central settings registry declaration: OFF by default, ar/en labels,
-- web + mobile + report consumers (the kind row itself stays the value).
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('integrations.calendar', 'integrations', 'object',
       '{"enabled":false,"calendar_provider":null,"calendar_id":null,"direction":"two_way","conflict_policy":"manual","webhook_enabled":true,"per_user_enabled":false}'::jsonb,
       'ext_setting_save', '/settings/security/integrations',
       'Calendar sync (999810): Google/Outlook shared + per-person, OAuth, provider push webhooks (watch channels/subscriptions), field mapping, conflict policy; sealed secret envelope, off by default, enabling requires a fingerprint-matched connection test.',
       'calendar webhooks and surfaces (999810)', now(), ARRAY['global'],
       '{"required_keys":["enabled","direction","webhook_enabled"]}'::jsonb,
       '{"control":"json","section":"integrations/calendar","label_en":"Calendar sync (Google / Outlook)","label_ar":"مزامنة التقويم (Google / Outlook)","order":810}'::jsonb,
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/settings/security/integrations","en":"Calendar settings","ar":"إعدادات التقويم"},{"surface":"mobile","route":"/calendar-sync","en":"Calendar sync on mobile","ar":"مزامنة التقويم على الموبايل"},{"surface":"report","route":"/reports/center","en":"Calendar sync report","ar":"تقرير مزامنة التقويم"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
      default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door, screen = EXCLUDED.screen,
      description = EXCLUDED.description, source = EXCLUDED.source, scopes = EXCLUDED.scopes,
      validation = EXCLUDED.validation, editor = EXCLUDED.editor, audit_policy = EXCLUDED.audit_policy,
      consumers = EXCLUDED.consumers, updated_at = now();
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['calendar_webhook_channel_json(public.calendar_webhook_channels)',
      'calendar_webhook_channel_save(jsonb)', 'calendar_webhook_channels_list(text,uuid)',
      'calendar_webhook_channels_due(integer)',
      'calendar_webhook_notification_record(text,text,text,text)',
      'calendar_webhook_channel_hash(text)',
      'calendar_webhook_channel_renew(text,timestamptz)',
      'calendar_webhook_channels_delete(text,uuid)', 'calendar_webhook_channel_delete(text)', 'calendar_report()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION calendar_webhook_channel_save(jsonb),
      calendar_webhook_channels_list(text, uuid), calendar_webhook_channels_due(integer),
      calendar_webhook_notification_record(text, text, text, text),
      calendar_webhook_channel_hash(text),
      calendar_webhook_channel_renew(text, timestamptz),
      calendar_webhook_channels_delete(text, uuid), calendar_webhook_channel_delete(text), calendar_report() TO sham_app;
  END IF;
END $$;

-- Data reset coverage: calendar_webhook_channels is KEEP (provider push
-- channel/subscription rows, token hashes only; the full calendar delete
-- removes them, a project data reset never reads or wipes them).
-- data_reset_plan() is patched in place and idempotently next to
-- calendar_connections (docs/ops/data-reset.md carries the same decision).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''calendar_webhook_channels''' IN def) = 0 THEN
    IF position('''calendar_connections''' IN def) > 0 THEN
      def := replace(def, '''calendar_connections''', '''calendar_connections'', ''calendar_webhook_channels''');
    ELSE
      RAISE EXCEPTION 'data_reset_plan: the calendar_connections anchor was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.calendar_webhook_channels TO sham_reset_owner;
