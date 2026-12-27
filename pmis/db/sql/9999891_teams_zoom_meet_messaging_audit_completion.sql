-- 9999891_teams_zoom_meet_messaging_audit_completion (packages 2/3/4/51):
-- catalogue tab 2 in settings_registry (ar/en, OFF), full-delete lifecycle
-- (connection row deleted, never emptied), Google Meet Watch/Push channel,
-- and the ONE automation_event_outbox as delivery/DLQ/log for Teams, Zoom,
-- Google Meet and extra messaging. Teams chat deliveries are migrated out
-- of the parallel outbound_deliveries queue into automation_event_outbox
-- (existing rows copied, legacy rows removed, new rows redirected by
-- trigger) and drained from there. Sealed secrets only; FORCE RLS.
-- Mirror: db/sql/9999891_teams_zoom_meet_messaging_audit_completion.sql

-- Catalogue tab 2 (messaging & meetings): one settings_registry seed per
-- package, OFF by default, ar/en labels, screen + report consumers named.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('integrations.teams', 'integrations', 'object', '{"enabled": false, "tab": 2}'::jsonb,
       'ext_setting_save', '/settings/integrations/external',
       'Microsoft Teams connector (package 2), catalogue tab 2 messaging & meetings. Off by default; sealed secret only.',
       'teams/zoom/meet/messaging audit completion (9999891)', now(), ARRAY['global'],
       '{"required_keys":["enabled","tab"]}'::jsonb,
       '{"control":"json","section":"integrations/messaging","tab":2,"label_en":"Microsoft Teams","label_ar":"مايكروسوفت تيمز","order":201}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/integrations/external","en":"Teams settings","ar":"إعدادات تيمز"},{"surface":"report","route":"/reports","en":"Connector report","ar":"تقرير الموصلات"},{"surface":"mobile","route":"connector-status","en":"Teams status","ar":"حالة تيمز"}]'::jsonb),
      ('integrations.zoom', 'integrations', 'object', '{"enabled": false, "tab": 2}'::jsonb,
       'ext_setting_save', '/settings/integrations/external',
       'Zoom connector (package 3), catalogue tab 2 messaging & meetings. Off by default; sealed secret only.',
       'teams/zoom/meet/messaging audit completion (9999891)', now(), ARRAY['global'],
       '{"required_keys":["enabled","tab"]}'::jsonb,
       '{"control":"json","section":"integrations/messaging","tab":2,"label_en":"Zoom","label_ar":"زووم","order":202}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/integrations/external","en":"Zoom settings","ar":"إعدادات زووم"},{"surface":"report","route":"/reports","en":"Connector report","ar":"تقرير الموصلات"},{"surface":"mobile","route":"connector-status","en":"Zoom status","ar":"حالة زووم"}]'::jsonb),
      ('integrations.google_meet', 'integrations', 'object', '{"enabled": false, "tab": 2}'::jsonb,
       'ext_setting_save', '/settings/integrations/external',
       'Google Meet connector (package 4) with Calendar Watch/Push, catalogue tab 2. Off by default; sealed secret only.',
       'teams/zoom/meet/messaging audit completion (9999891)', now(), ARRAY['global'],
       '{"required_keys":["enabled","tab"]}'::jsonb,
       '{"control":"json","section":"integrations/messaging","tab":2,"label_en":"Google Meet","label_ar":"جوجل ميت","order":203}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/integrations/external","en":"Google Meet settings","ar":"إعدادات جوجل ميت"},{"surface":"report","route":"/reports","en":"Connector report","ar":"تقرير الموصلات"},{"surface":"mobile","route":"connector-status","en":"Google Meet status","ar":"حالة جوجل ميت"}]'::jsonb),
      ('integrations.extra_messaging', 'integrations', 'object', '{"enabled": false, "tab": 2}'::jsonb,
       'ext_setting_save', '/settings/integrations/external',
       'Extra messaging Discord/Mattermost/Rocket.Chat/Webex/Jitsi/Viber/Signal (package 51), catalogue tab 2. Off by default; sealed secret only.',
       'teams/zoom/meet/messaging audit completion (9999891)', now(), ARRAY['global'],
       '{"required_keys":["enabled","tab"]}'::jsonb,
       '{"control":"json","section":"integrations/messaging","tab":2,"label_en":"Extra messaging channels","label_ar":"قنوات مراسلة إضافية","order":204}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/integrations/external","en":"Extra messaging settings","ar":"إعدادات المراسلة الإضافية"},{"surface":"report","route":"/reports","en":"Connector report","ar":"تقرير الموصلات"},{"surface":"mobile","route":"connector-status","en":"Extra messaging status","ar":"حالة المراسلة الإضافية"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- Google Meet Watch/Push channel (one per connection).
CREATE TABLE IF NOT EXISTS public.google_meet_watch_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id text NOT NULL UNIQUE CHECK (char_length(btrim(channel_id)) BETWEEN 1 AND 200),
  resource_id text NOT NULL CHECK (char_length(btrim(resource_id)) BETWEEN 1 AND 500),
  expiration_ms bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.google_meet_watch_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_watch_channels FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.google_meet_watch_channels';
  EXECUTE format('CREATE POLICY rls_definer ON public.google_meet_watch_channels TO %s USING (true) WITH CHECK (true)',
    (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
      WHERE rolname IN ('pmis_definer', 'sham_definer', 'pmis_reset_owner', 'sham_reset_owner')));
  EXECUTE 'REVOKE ALL ON public.google_meet_watch_channels FROM PUBLIC';
END $$;

-- FORCE RLS, literal, on every package table (static RLS gate reads these).
ALTER TABLE public.ext_integration_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.teams_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.teams_meeting_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_meeting_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.teams_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams_connection_tests FORCE ROW LEVEL SECURITY;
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
ALTER TABLE public.google_meet_meeting_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_meeting_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_connection_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_connection_tests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_imported_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_meet_imported_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_webhook_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intfw_webhook_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_destinations FORCE ROW LEVEL SECURITY;

-- The ONE delivery/DLQ/log door for packages 2/3/4/51 on
-- automation_event_outbox: dedupe UNIQUE, retry backoff via available_at,
-- dead-letter after the shared attempt cap, replay by the existing
-- admin_automation_event_replay door. Subject is redacted by the caller.
CREATE OR REPLACE FUNCTION public.connector_outbox_record(
  p_kind text, p_event text, p_subject jsonb, p_dedupe text, p_status text,
  p_attempt integer, p_delay_seconds integer, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_seq bigint; v_status text;
BEGIN
  IF p_kind NOT IN ('teams', 'zoom', 'google_meet', 'extra_messaging') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  v_status := CASE WHEN p_status IN ('pending', 'done', 'dead') THEN p_status ELSE 'pending' END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, last_error, processed_at)
  VALUES (left(btrim(p_dedupe), 200), p_kind, left(btrim(p_event), 60),
    coalesce(p_subject, '{}'::jsonb),
    public.automation_event_subject_key(coalesce(p_subject, '{}'::jsonb), left(btrim(p_dedupe), 200)),
    v_status, greatest(coalesce(p_attempt, 1), 0),
    now() + make_interval(secs => least(greatest(coalesce(p_delay_seconds, 0), 0), 3600)),
    left(p_error, 500), CASE WHEN v_status = 'pending' THEN NULL ELSE now() END)
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, last_error = EXCLUDED.last_error,
        processed_at = EXCLUDED.processed_at, updated_at = now()
    WHERE public.automation_event_outbox.status <> 'done'
  RETURNING seq INTO v_seq;
  IF v_seq IS NULL THEN
    SELECT seq INTO v_seq FROM public.automation_event_outbox WHERE dedupe_key = left(btrim(p_dedupe), 200);
    RETURN jsonb_build_object('duplicate', true, 'seq', v_seq, 'status', 'done');
  END IF;
  RETURN jsonb_build_object('duplicate', false, 'seq', v_seq, 'status', v_status);
END $$;

-- Report Center rows: dead/pending/done per package from the one outbox.
CREATE OR REPLACE FUNCTION public.connector_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('rows', coalesce((SELECT jsonb_agg(r ORDER BY r.package_no) FROM (
    SELECT p.package_no, p.key,
      (SELECT count(*) FROM public.automation_event_outbox o
        WHERE o.source = p.key AND o.status = 'dead') AS dead_letters,
      (SELECT count(*) FROM public.automation_event_outbox o
        WHERE o.source = p.key AND o.status = 'pending') AS pending,
      (SELECT count(*) FROM public.automation_event_outbox o
        WHERE o.source = p.key AND o.status = 'done') AS done,
      (SELECT max(o.processed_at) FROM public.automation_event_outbox o
        WHERE o.source = p.key) AS last_processed_at
    FROM (VALUES (2, 'teams'), (3, 'zoom'), (4, 'google_meet'), (51, 'extra_messaging'))
      AS p(package_no, key)) r), '[]'::jsonb));
END $$;

-- Meet watch channel doors.
CREATE OR REPLACE FUNCTION public.google_meet_watch_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.google_meet_watch_channels;
BEGIN
  SELECT * INTO r FROM public.google_meet_watch_channels ORDER BY updated_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  RETURN jsonb_build_object('channel_id', r.channel_id, 'resource_id', r.resource_id,
    'expiration_ms', r.expiration_ms);
END $$;
CREATE OR REPLACE FUNCTION public.google_meet_watch_save(
  p_channel text, p_resource text, p_expiration bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.google_meet_watch_channels WHERE channel_id <> p_channel;
  INSERT INTO public.google_meet_watch_channels (channel_id, resource_id, expiration_ms)
  VALUES (p_channel, p_resource, p_expiration)
  ON CONFLICT (channel_id) DO UPDATE
    SET resource_id = EXCLUDED.resource_id, expiration_ms = EXCLUDED.expiration_ms,
        updated_at = now();
  RETURN jsonb_build_object('saved', true, 'channel_id', p_channel);
END $$;
CREATE OR REPLACE FUNCTION public.google_meet_watch_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.google_meet_watch_channels;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('deleted', n);
END $$;

-- Full-delete lifecycle: the connection row is DELETED (never emptied),
-- with subscriptions, links, tests, queue, OAuth and outbox rows.
CREATE OR REPLACE FUNCTION public.connector_connection_delete(p_kind text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; total int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind NOT IN ('teams', 'zoom', 'google_meet', 'extra_messaging') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  DELETE FROM public.intfw_webhook_subscriptions WHERE connection_key = p_kind;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  IF p_kind = 'teams' THEN
    DELETE FROM public.teams_messages; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.teams_meeting_links; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.teams_connection_tests; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  ELSIF p_kind = 'zoom' THEN
    DELETE FROM public.zoom_sync_queue; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_decision_links; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_attendance; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_artifacts; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_invites; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_events; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_meetings; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_oauth_tokens; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.zoom_oauth_states; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  ELSIF p_kind = 'google_meet' THEN
    DELETE FROM public.google_meet_watch_channels; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.google_meet_imported_events; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.google_meet_meeting_links; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.google_meet_connection_tests; GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END IF;
  DELETE FROM public.automation_event_outbox WHERE source = p_kind;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  DELETE FROM public.ext_integration_settings WHERE kind = p_kind;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  PERFORM public.log_audit_write('connector_connection_delete', 'ext_integration_setting',
    p_kind, jsonb_build_object('kind', p_kind),
    jsonb_build_object('deleted', true, 'rows_deleted', total), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'kind', p_kind, 'rows_deleted', total);
END $$;

-- Teams chat deliveries: migrate the parallel queue rows into the ONE
-- automation_event_outbox, remove the legacy rows, and redirect every new
-- Teams chat delivery there by trigger (other destination kinds keep their
-- existing doors; no feature is reduced).
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL
     AND to_regclass('public.outbound_destinations') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, created_at, processed_at)
    SELECT 'teams:delivery:' || l.destination_id::text || ':' || l.notification_id::text,
      'teams', 'chat_delivery',
      jsonb_build_object('destination_id', l.destination_id, 'event', l.event,
        'notification_id', l.notification_id, 'payload', l.payload),
      l.destination_id::text,
      CASE l.status WHEN 'sent' THEN 'done' WHEN 'dead' THEN 'dead'
        WHEN 'blocked' THEN 'dead' ELSE 'pending' END,
      l.attempts, l.next_attempt_at, l.last_error, l.created_at, l.sent_at
    FROM public.outbound_deliveries l
    JOIN public.outbound_destinations d ON d.id = l.destination_id
    WHERE d.kind = 'chat'
      AND (d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com')
    ON CONFLICT (dedupe_key) DO NOTHING;
    DELETE FROM public.outbound_deliveries l
    USING public.outbound_destinations d
    WHERE d.id = l.destination_id AND d.kind = 'chat'
      AND (d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.teams_delivery_redirect() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.outbound_destinations;
BEGIN
  SELECT * INTO d FROM public.outbound_destinations WHERE id = NEW.destination_id;
  IF FOUND AND d.kind = 'chat'
     AND (d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com') THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts, available_at)
    VALUES ('teams:delivery:' || NEW.destination_id::text || ':' || NEW.notification_id::text,
      'teams', 'chat_delivery',
      jsonb_build_object('destination_id', NEW.destination_id, 'event', NEW.event,
        'notification_id', NEW.notification_id, 'payload', NEW.payload),
      NEW.destination_id::text, 'pending', 0, NEW.next_attempt_at)
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS teams_delivery_redirect_trg ON public.outbound_deliveries;
    CREATE TRIGGER teams_delivery_redirect_trg
      BEFORE INSERT ON public.outbound_deliveries
      FOR EACH ROW EXECUTE FUNCTION public.teams_delivery_redirect();
  END IF;
END $$;

-- Claim/mark Teams chat deliveries from the one outbox (worker doors).
CREATE OR REPLACE FUNCTION public.connector_outbox_claim_teams(p_limit integer)
RETURNS TABLE (id uuid, destination_id uuid, secret_enc text, payload jsonb, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.id FROM public.automation_event_outbox o
    JOIN public.outbound_destinations d
      ON d.id = (o.subject ->> 'destination_id')::uuid
    WHERE o.source = 'teams' AND o.event = 'chat_delivery'
      AND o.status = 'pending' AND o.available_at <= now()
      AND d.kind = 'chat' AND d.active AND d.archived_at IS NULL
    ORDER BY o.available_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
    FOR UPDATE OF o SKIP LOCKED)
  UPDATE public.automation_event_outbox o
    SET attempts = o.attempts + 1, available_at = now() + interval '2 minutes',
        updated_at = now()
  FROM due WHERE o.id = due.id
  RETURNING o.id, (o.subject ->> 'destination_id')::uuid,
    (SELECT d.secret_enc FROM public.outbound_destinations d
      WHERE d.id = (o.subject ->> 'destination_id')::uuid),
    coalesce(o.subject -> 'payload', '{}'::jsonb), o.attempts;
END $$;
CREATE OR REPLACE FUNCTION public.connector_outbox_mark(
  p_id uuid, p_ok boolean, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a int;
BEGIN
  SELECT attempts INTO a FROM public.automation_event_outbox WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_ok THEN
    UPDATE public.automation_event_outbox
      SET status = 'done', processed_at = now(), last_error = NULL, updated_at = now()
      WHERE id = p_id;
  ELSIF a >= 5 THEN
    UPDATE public.automation_event_outbox
      SET status = 'dead', processed_at = now(), last_error = left(p_error, 500),
          updated_at = now()
      WHERE id = p_id;
  ELSE
    UPDATE public.automation_event_outbox
      SET last_error = left(p_error, 500), updated_at = now(),
          available_at = now() + make_interval(secs => least(3600, 30 * (2 ^ greatest(a - 1, 0))))
      WHERE id = p_id;
  END IF;
END $$;

-- Delivery log page: connector rows from the one outbox plus the remaining
-- destination kinds, cursor-paginated, no secret material.
CREATE OR REPLACE FUNCTION public.admin_outbound_deliveries_page(p_limit integer, p_cursor text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 200); rows jsonb; nxt text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT coalesce(jsonb_agg(r ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb) INTO rows FROM (
    SELECT * FROM (
      SELECT o.id, coalesce(d.label, o.source) AS destination, o.source AS kind,
             o.event, CASE o.status WHEN 'done' THEN 'sent' WHEN 'pending' THEN 'queued'
               ELSE o.status END AS status,
             o.attempts, NULL::int AS last_status, o.last_error, o.created_at,
             o.processed_at AS sent_at
      FROM public.automation_event_outbox o
      LEFT JOIN public.outbound_destinations d
        ON d.id = CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
          THEN (o.subject ->> 'destination_id')::uuid END
      WHERE o.source IN ('teams', 'zoom', 'google_meet', 'extra_messaging')
      UNION ALL
      SELECT l.id, d.label, d.kind, l.event, l.status, l.attempts, l.last_status,
             l.last_error, l.created_at, l.sent_at
      FROM public.outbound_deliveries l
      JOIN public.outbound_destinations d ON d.id = l.destination_id
    ) all_rows
    WHERE p_cursor IS NULL OR (all_rows.created_at, all_rows.id) < (
      SELECT c.created_at, c.id FROM (
        SELECT id, created_at FROM public.automation_event_outbox
        UNION ALL SELECT id, created_at FROM public.outbound_deliveries) c
      WHERE c.id = p_cursor::uuid)
    ORDER BY all_rows.created_at DESC, all_rows.id DESC LIMIT lim) r;
  SELECT r ->> 'id' INTO nxt FROM jsonb_array_elements(rows) r
   ORDER BY (r ->> 'created_at')::timestamptz ASC LIMIT 1;
  RETURN jsonb_build_object('items', rows,
    'next_cursor', CASE WHEN jsonb_array_length(rows) = lim THEN nxt ELSE NULL END,
    'total', jsonb_array_length(rows));
END $$;

-- Full delete of a destination: outbox rows + legacy rows + destination.
CREATE OR REPLACE FUNCTION public.admin_delete_outbound_destination(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.outbound_destinations; n int; total int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_destinations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.automation_event_outbox
   WHERE subject ->> 'destination_id' = p_id::text;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  DELETE FROM public.outbound_deliveries WHERE destination_id = p_id;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  DELETE FROM public.outbound_destinations WHERE id = p_id;
  PERFORM public.log_audit_write('outbound_destination_delete', 'outbound_destination', p_id::text,
    jsonb_build_object('kind', cur.kind, 'label', cur.label, 'deliveries_deleted', total),
    jsonb_build_object('deleted', true), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id, 'deliveries_deleted', total);
END $$;

REVOKE ALL ON FUNCTION public.connector_outbox_record(text,text,jsonb,text,text,integer,integer,text),
  public.connector_report_json(), public.google_meet_watch_json(),
  public.google_meet_watch_save(text,text,bigint,text), public.google_meet_watch_delete(text),
  public.connector_connection_delete(text,text),
  public.connector_outbox_claim_teams(integer),
  public.connector_outbox_mark(uuid,boolean,integer,text),
  public.admin_outbound_deliveries_page(integer,text),
  public.admin_delete_outbound_destination(uuid,text) FROM PUBLIC;
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY[
      'connector_outbox_record(text,text,jsonb,text,text,integer,integer,text)',
      'connector_report_json()', 'google_meet_watch_json()',
      'google_meet_watch_save(text,text,bigint,text)', 'google_meet_watch_delete(text)',
      'connector_connection_delete(text,text)', 'connector_outbox_claim_teams(integer)',
      'connector_outbox_mark(uuid,boolean,integer,text)',
      'admin_outbound_deliveries_page(integer,text)',
      'admin_delete_outbound_destination(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
