-- 9999891_teams_zoom_meet_messaging_audit_completion (packages 2/3/4/51):
-- catalogue tab 2 in settings_registry (ar/en, OFF), full-delete lifecycle
-- (connection row deleted, never emptied), Google Meet Watch/Push channel,
-- and the ONE automation_event_outbox as delivery/DLQ/log for Teams, Zoom,
-- Google Meet and extra messaging. EVERY outbound delivery (Teams and
-- non-Teams: webhook, Slack chat, email record, whatsapp/sms/telegram/
-- mock/custom channels and recipient rows) is migrated out of the
-- parallel outbound_deliveries queue into automation_event_outbox
-- (existing rows copied with every field, legacy rows removed, every
-- enqueue door and every direct insert redirected there) and drained
-- from there by the one outbound worker. Sealed secrets only; FORCE RLS.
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
  IF p_kind NOT IN ('teams', 'zoom', 'google_meet', 'extra_messaging',
      'extra_discord', 'extra_mattermost', 'extra_rocket_chat', 'extra_webex',
      'extra_jitsi', 'extra_viber', 'extra_signal') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  v_status := CASE WHEN p_status IN ('pending', 'done', 'dead') THEN p_status ELSE 'pending' END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, last_error, processed_at)
  VALUES (left(btrim(p_dedupe), 200), p_kind, left(btrim(p_event), 60),
    coalesce(p_subject, '{}'::jsonb) || '{"connector_delivery": true}'::jsonb,
    left(btrim(p_dedupe), 200),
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
    FROM (VALUES (2, 'teams'), (3, 'zoom'), (4, 'google_meet'), (51, 'extra_messaging'),
      (51, 'extra_discord'), (51, 'extra_mattermost'), (51, 'extra_rocket_chat'),
      (51, 'extra_webex'), (51, 'extra_jitsi'), (51, 'extra_viber'),
      (51, 'extra_signal'))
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

-- ---------------------------------------------------------------------
-- ONE outbox for every outbound delivery (Teams and non-Teams).
-- Subject contract (no secret material): outbound_delivery=true,
-- destination_id, notification_id, event (the original delivery event),
-- payload, channel, recipient_id, kind, legacy_status
-- (queued/sent/dead/blocked), held_since, provider_message_id,
-- last_status, dead_at, requeues. The outbox row id IS the delivery id
-- every door already returns; dedupe_key is the old unique identity
-- (destination+notification, or channel+notification for recipient
-- rows; Teams keeps its teams:delivery: identity).
CREATE OR REPLACE FUNCTION public.outbound_delivery_enqueue(
  p_destination uuid, p_event text, p_notification uuid, p_payload jsonb,
  p_channel text DEFAULT NULL, p_recipient uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.outbound_destinations; ch text := p_channel; recip uuid := p_recipient;
  v_status text := 'queued'; v_error text; v_source text := 'outbound';
  v_event text := 'delivery'; v_dedupe text; v_id uuid; v_kind text;
BEGIN
  IF p_destination IS NOT NULL THEN
    SELECT * INTO d FROM public.outbound_destinations WHERE id = p_destination;
    IF NOT FOUND THEN RETURN NULL; END IF;
    v_kind := d.kind;
    -- outbound_deliveries_fill(): messenger/custom destinations ride
    -- their channel, only while that channel is enabled.
    IF d.kind IN ('whatsapp', 'sms', 'telegram', 'mock')
       OR d.kind ~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN
      IF NOT EXISTS (SELECT 1 FROM public.outbound_channels c
                      WHERE c.channel = d.kind AND c.enabled) THEN
        RETURN NULL;
      END IF;
      ch := d.kind;
      IF recip IS NULL THEN
        SELECT n.user_id INTO recip FROM public.notifications n WHERE n.id = p_notification;
      END IF;
    END IF;
    -- outbound_suppression_guard(): a suppressed endpoint/address (or
    -- destination id for webhook/chat/email/custom) is blocked at
    -- enqueue, before the worker ever claims it.
    IF coalesce(ch, d.kind) IN ('webhook', 'chat', 'email')
       OR coalesce(ch, d.kind) ~ '^custom_' THEN
      IF public.outbound_is_suppressed(coalesce(ch, d.kind), d.target)
         OR public.outbound_is_suppressed(coalesce(ch, d.kind), p_destination::text) THEN
        v_status := 'blocked'; v_error := 'suppressed';
      END IF;
    ELSIF public.outbound_is_suppressed(coalesce(ch, d.kind), d.target) THEN
      v_status := 'blocked'; v_error := 'suppressed';
    END IF;
    IF d.kind = 'chat'
       AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com' THEN
      v_source := 'teams'; v_event := 'chat_delivery';
      v_dedupe := 'teams:delivery:' || p_destination::text || ':' || p_notification::text;
    ELSE
      v_dedupe := 'outbound:delivery:' || p_destination::text || ':' || p_notification::text;
    END IF;
  ELSE
    IF ch IS NULL OR p_notification IS NULL THEN RETURN NULL; END IF;
    v_kind := ch;
    v_dedupe := 'outbound:delivery:' || ch || ':' || p_notification::text;
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, last_error, processed_at, dead_at)
  VALUES (left(v_dedupe, 240), v_source, v_event,
    jsonb_build_object('outbound_delivery', true,
      'destination_id', p_destination, 'notification_id', p_notification,
      'event', p_event, 'payload', coalesce(p_payload, '{}'::jsonb),
      'channel', ch, 'recipient_id', recip, 'kind', v_kind,
      'legacy_status', v_status, 'held_since', NULL,
      'provider_message_id', NULL, 'last_status', NULL,
      'dead_at', NULL, 'requeues', 0),
    left(v_dedupe, 240),
    CASE WHEN v_status = 'queued' THEN 'pending' ELSE 'dead' END,
    0, now(), v_error, NULL, NULL)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Immediate finish (the email path enqueues through the mail outbox in
-- the same transaction and records the outcome here, attempts = 1).
CREATE OR REPLACE FUNCTION public.outbound_delivery_finish(
  p_id uuid, p_ok boolean, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_id IS NULL THEN RETURN; END IF;
  UPDATE public.automation_event_outbox
     SET status = CASE WHEN p_ok THEN 'done' ELSE 'dead' END,
         attempts = 1,
         processed_at = now(),
         dead_at = CASE WHEN p_ok THEN NULL ELSE now() END,
         last_error = CASE WHEN p_ok THEN NULL ELSE left(p_error, 300) END,
         subject = subject || jsonb_build_object(
           'legacy_status', CASE WHEN p_ok THEN 'sent' ELSE 'dead' END,
           'dead_at', CASE WHEN p_ok THEN NULL ELSE now() END),
         updated_at = now()
   WHERE id = p_id AND subject ? 'outbound_delivery';
END $$;

-- Migrate every legacy row, every field, then remove the legacy rows.
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status,
       attempts, available_at, last_error, created_at, processed_at, dead_at)
    SELECT l.id,
      left(CASE WHEN d.kind = 'chat'
                  AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
                THEN 'teams:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                WHEN l.destination_id IS NOT NULL
                THEN 'outbound:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                ELSE 'outbound:delivery:' || coalesce(l.channel, 'unknown') || ':' || l.notification_id::text
           END, 240),
      CASE WHEN d.kind = 'chat'
             AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
           THEN 'teams' ELSE 'outbound' END,
      CASE WHEN d.kind = 'chat'
             AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
           THEN 'chat_delivery' ELSE 'delivery' END,
      jsonb_build_object('outbound_delivery', true,
        'destination_id', l.destination_id, 'notification_id', l.notification_id,
        'event', l.event, 'payload', l.payload, 'channel', l.channel,
        'recipient_id', l.recipient_id, 'kind', coalesce(d.kind, l.channel),
        'legacy_status', l.status, 'held_since', l.held_since,
        'provider_message_id', l.provider_message_id,
        'last_status', l.last_status, 'dead_at', l.dead_at,
        'requeues', coalesce(l.requeues, 0)),
      left(CASE WHEN d.kind = 'chat'
                  AND d.target ~* 'webhook\.office\.com|logic\.azure\.com|powerplatform\.com'
                THEN 'teams:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                WHEN l.destination_id IS NOT NULL
                THEN 'outbound:delivery:' || l.destination_id::text || ':' || l.notification_id::text
                ELSE 'outbound:delivery:' || coalesce(l.channel, 'unknown') || ':' || l.notification_id::text
           END, 240),
      CASE l.status WHEN 'sent' THEN 'done' WHEN 'queued' THEN 'pending'
        ELSE 'dead' END,
      l.attempts, l.next_attempt_at, l.last_error, l.created_at,
      coalesce(l.sent_at, l.dead_at), l.dead_at
    FROM public.outbound_deliveries l
    LEFT JOIN public.outbound_destinations d ON d.id = l.destination_id
    ON CONFLICT (dedupe_key) DO NOTHING;
    DELETE FROM public.outbound_deliveries;
  END IF;
END $$;

-- Any direct insert that still names the legacy table (a door this
-- migration did not rewrite, a future carrier) is redirected into the
-- one outbox and writes no legacy row. Runs last (zz_) so the fill and
-- suppression triggers have already shaped NEW.
CREATE OR REPLACE FUNCTION public.outbound_delivery_redirect() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid;
BEGIN
  IF NEW.status = 'queued' THEN
    v_id := public.outbound_delivery_enqueue(NEW.destination_id, NEW.event,
      NEW.notification_id, NEW.payload, NEW.channel, NEW.recipient_id);
    IF v_id IS NOT NULL AND (NEW.attempts <> 0 OR NEW.next_attempt_at > now()) THEN
      UPDATE public.automation_event_outbox
         SET attempts = NEW.attempts, available_at = NEW.next_attempt_at,
             last_error = NEW.last_error, updated_at = now()
       WHERE id = v_id;
    END IF;
  ELSE
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status,
       attempts, available_at, last_error, created_at, processed_at, dead_at)
    VALUES (coalesce(NEW.id, gen_random_uuid()),
      left('outbound:delivery:' || coalesce(NEW.destination_id::text, NEW.channel, 'unknown')
        || ':' || NEW.notification_id::text, 240),
      'outbound', 'delivery',
      jsonb_build_object('outbound_delivery', true,
        'destination_id', NEW.destination_id, 'notification_id', NEW.notification_id,
        'event', NEW.event, 'payload', NEW.payload, 'channel', NEW.channel,
        'recipient_id', NEW.recipient_id, 'kind', NEW.channel,
        'legacy_status', NEW.status, 'held_since', NEW.held_since,
        'provider_message_id', NEW.provider_message_id,
        'last_status', NEW.last_status, 'dead_at', NEW.dead_at,
        'requeues', coalesce(NEW.requeues, 0)),
      left('outbound:delivery:' || coalesce(NEW.destination_id::text, NEW.channel, 'unknown')
        || ':' || NEW.notification_id::text, 240),
      CASE NEW.status WHEN 'sent' THEN 'done' ELSE 'dead' END,
      NEW.attempts, NEW.next_attempt_at, NEW.last_error, NEW.created_at,
      coalesce(NEW.sent_at, NEW.dead_at), NEW.dead_at)
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS teams_delivery_redirect_trg ON public.outbound_deliveries;
    DROP TRIGGER IF EXISTS zz_outbound_delivery_redirect ON public.outbound_deliveries;
    CREATE TRIGGER zz_outbound_delivery_redirect
      BEFORE INSERT ON public.outbound_deliveries
      FOR EACH ROW EXECUTE FUNCTION public.outbound_delivery_redirect();
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.teams_delivery_redirect();

-- Worker claim: webhook + chat (Slack and Teams) from the one outbox.
CREATE OR REPLACE FUNCTION public.outbound_claim(p_limit integer)
RETURNS TABLE (id uuid, destination_id uuid, url text, secret_enc text,
               payload jsonb, attempts integer, kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.id FROM public.automation_event_outbox o
    JOIN public.outbound_destinations d
      ON d.id = (o.subject ->> 'destination_id')::uuid
    WHERE o.subject ? 'outbound_delivery'
      AND o.status = 'pending' AND o.subject ->> 'legacy_status' = 'queued'
      AND o.available_at <= now()
      AND d.kind IN ('webhook', 'chat') AND d.active AND d.archived_at IS NULL
    ORDER BY o.available_at
    LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
    FOR UPDATE OF o SKIP LOCKED)
  UPDATE public.automation_event_outbox o
     SET attempts = o.attempts + 1,
         available_at = now() + interval '2 minutes', updated_at = now()
    FROM due WHERE o.id = due.id
  RETURNING o.id, (o.subject ->> 'destination_id')::uuid,
    (SELECT d.target FROM public.outbound_destinations d
      WHERE d.id = (o.subject ->> 'destination_id')::uuid),
    (SELECT d.secret_enc FROM public.outbound_destinations d
      WHERE d.id = (o.subject ->> 'destination_id')::uuid),
    coalesce(o.subject -> 'payload', '{}'::jsonb), o.attempts,
    (SELECT d.kind FROM public.outbound_destinations d
      WHERE d.id = (o.subject ->> 'destination_id')::uuid);
END $$;

-- Worker claim: messenger/custom channels and recipient rows.
CREATE OR REPLACE FUNCTION public.outbound_claim_channels(p_limit integer)
RETURNS TABLE (id uuid, destination_id uuid, channel text, target text,
               payload jsonb, attempts integer, provider text, sender text,
               secret_enc text, templates jsonb, definition jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION '%: only the outbound_send job may call it', 'outbound_worker'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  UPDATE public.automation_event_outbox o
     SET subject = o.subject || jsonb_build_object('held_since',
           coalesce(o.subject -> 'held_since', to_jsonb(now()))),
         updated_at = now()
   WHERE o.subject ? 'outbound_delivery' AND o.status = 'pending'
     AND o.subject ->> 'legacy_status' = 'queued'
     AND o.subject ->> 'channel' IS NOT NULL AND o.available_at <= now()
     AND o.subject ->> 'recipient_id' IS NOT NULL
     AND NOT public.notif_kind_mandatory(o.subject ->> 'event')
     AND public.notif_user_quiet((o.subject ->> 'recipient_id')::uuid);
  RETURN QUERY
  WITH due AS (
    SELECT o.id FROM public.automation_event_outbox o
      LEFT JOIN public.outbound_destinations d
        ON d.id = CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
          THEN (o.subject ->> 'destination_id')::uuid END
      JOIN public.outbound_channels c ON c.channel = o.subject ->> 'channel'
     WHERE o.subject ? 'outbound_delivery' AND o.status = 'pending'
       AND o.subject ->> 'legacy_status' = 'queued'
       AND o.subject ->> 'channel' IS NOT NULL AND o.available_at <= now()
       AND c.enabled
       AND ((d.id IS NOT NULL AND d.active AND d.archived_at IS NULL)
            OR (o.subject ->> 'destination_id' IS NULL AND c.to_recipient
                AND NOT ((o.subject ->> 'channel') = ANY (coalesce(
                  (SELECT x.channel_optout FROM public.notification_user_prefs x
                    WHERE x.user_id = (o.subject ->> 'recipient_id')::uuid),
                  '{}'::text[])))
                AND public.notif_personal_channel_on(
                  (o.subject ->> 'recipient_id')::uuid,
                  o.subject ->> 'event', o.subject ->> 'channel')))
       AND (o.subject ->> 'recipient_id' IS NULL
            OR public.notif_kind_mandatory(o.subject ->> 'event')
            OR NOT public.notif_user_quiet((o.subject ->> 'recipient_id')::uuid))
     ORDER BY o.available_at
     LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
     FOR UPDATE OF o SKIP LOCKED)
  UPDATE public.automation_event_outbox o
     SET attempts = o.attempts + 1,
         available_at = now() + interval '2 minutes',
         subject = o.subject || '{"held_since": null}'::jsonb,
         updated_at = now()
    FROM due WHERE o.id = due.id
  RETURNING o.id,
    CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
      THEN (o.subject ->> 'destination_id')::uuid END,
    o.subject ->> 'channel',
    coalesce((SELECT d.target FROM public.outbound_destinations d
               WHERE d.id = CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
                 THEN (o.subject ->> 'destination_id')::uuid END),
             public.outbound_user_number(
               CASE WHEN o.subject ->> 'recipient_id' ~ '^[0-9a-f-]{36}$'
                 THEN (o.subject ->> 'recipient_id')::uuid END), ''),
    coalesce(o.subject -> 'payload', '{}'::jsonb), o.attempts,
    (SELECT c.provider FROM public.outbound_channels c
      WHERE c.channel = o.subject ->> 'channel'),
    (SELECT c.sender FROM public.outbound_channels c
      WHERE c.channel = o.subject ->> 'channel'),
    (SELECT c.secret_enc FROM public.outbound_channels c
      WHERE c.channel = o.subject ->> 'channel'),
    (SELECT c.templates FROM public.outbound_channels c
      WHERE c.channel = o.subject ->> 'channel'),
    (SELECT c.definition FROM public.outbound_channels c
      WHERE c.channel = o.subject ->> 'channel');
END $$;

-- Mark: webhook/chat. Teams keeps its 5-attempt cap, the rest 3.
CREATE OR REPLACE FUNCTION public.outbound_mark(
  p_id uuid, p_ok boolean, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a int; src text; cap int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION 'permission denied: outbound_mark runs only as the signed outbound_send job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT attempts, source INTO a, src FROM public.automation_event_outbox
   WHERE id = p_id AND subject ? 'outbound_delivery' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  cap := CASE WHEN src = 'teams' THEN 5 ELSE 3 END;
  IF p_ok THEN
    UPDATE public.automation_event_outbox
       SET status = 'done', processed_at = now(), dead_at = NULL,
           last_error = NULL, updated_at = now(),
           subject = subject || jsonb_build_object('legacy_status', 'sent',
             'last_status', p_http, 'dead_at', NULL)
     WHERE id = p_id;
  ELSIF a >= cap THEN
    UPDATE public.automation_event_outbox
       SET status = 'dead', processed_at = now(), dead_at = now(),
           last_error = left(p_error, 300), updated_at = now(),
           subject = subject || jsonb_build_object('legacy_status', 'dead',
             'last_status', p_http, 'dead_at', now())
     WHERE id = p_id;
    PERFORM public.ext_audit('outbound_delivery_dead', 'outbound_delivery', p_id::text, NULL,
      jsonb_build_object('attempts', a, 'error', left(p_error, 300)), 'dead letter');
    PERFORM public.integration_resilience_alert('Outbound delivery dead-lettered',
      'Delivery ' || p_id::text || ' exhausted its attempts: '
        || coalesce(left(p_error, 300), 'unknown')
        || '. Automatic requeue follows the dead-letter settings.',
      '/settings/integrations');
  ELSE
    UPDATE public.automation_event_outbox
       SET last_error = left(p_error, 300), updated_at = now(),
           available_at = now() + (CASE a WHEN 1 THEN interval '1 minute'
             ELSE interval '5 minutes' END),
           subject = subject || jsonb_build_object('last_status', p_http)
     WHERE id = p_id;
  END IF;
END $$;

-- Mark: messenger/custom channels (channel backoff + escalation).
CREATE OR REPLACE FUNCTION public.outbound_mark_channel(
  p_id uuid, p_ok boolean, p_retry boolean, p_provider_id text,
  p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a integer; ch text; m integer; bo integer[];
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION '%: only the outbound_send job may call it', 'outbound_worker'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT attempts, subject ->> 'channel' INTO a, ch
    FROM public.automation_event_outbox
   WHERE id = p_id AND subject ? 'outbound_delivery' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT c.max_attempts, c.backoff_minutes INTO m, bo
    FROM public.outbound_channels c WHERE c.channel = ch;
  m := coalesce(m, 3);
  IF p_ok THEN
    UPDATE public.automation_event_outbox
       SET status = 'done', processed_at = now(), dead_at = NULL,
           last_error = NULL, updated_at = now(),
           subject = subject || jsonb_build_object('legacy_status', 'sent',
             'last_status', p_http, 'dead_at', NULL,
             'provider_message_id', left(p_provider_id, 200))
     WHERE id = p_id;
  ELSIF NOT coalesce(p_retry, false) OR a >= m THEN
    UPDATE public.automation_event_outbox
       SET status = 'dead', processed_at = now(), dead_at = now(),
           last_error = left(p_error, 300), updated_at = now(),
           subject = subject || jsonb_build_object('legacy_status', 'dead',
             'last_status', p_http, 'dead_at', now())
     WHERE id = p_id;
    PERFORM public.outbound_channel_failure_escalate(p_id, ch, p_error);
  ELSE
    UPDATE public.automation_event_outbox
       SET last_error = left(p_error, 300), updated_at = now(),
           available_at = now() + make_interval(
             mins => coalesce(bo[least(a, cardinality(bo))], 5)),
           subject = subject || jsonb_build_object('last_status', p_http)
     WHERE id = p_id;
  END IF;
END $$;

-- Teams claim/mark doors kept for the connector report/replay surface;
-- the worker itself claims Teams through outbound_claim above.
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
      AND o.subject ? 'outbound_delivery'
      AND o.status = 'pending' AND o.subject ->> 'legacy_status' = 'queued'
      AND o.available_at <= now()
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
  SELECT attempts INTO a FROM public.automation_event_outbox
   WHERE id = p_id AND subject ? 'outbound_delivery' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_ok THEN
    UPDATE public.automation_event_outbox
      SET status = 'done', processed_at = now(), dead_at = NULL,
          last_error = NULL, updated_at = now(),
          subject = subject || jsonb_build_object('legacy_status', 'sent',
            'last_status', p_http, 'dead_at', NULL)
      WHERE id = p_id;
  ELSIF a >= 5 THEN
    UPDATE public.automation_event_outbox
      SET status = 'dead', processed_at = now(), dead_at = now(),
          last_error = left(p_error, 500), updated_at = now(),
          subject = subject || jsonb_build_object('legacy_status', 'dead',
            'last_status', p_http, 'dead_at', now())
      WHERE id = p_id;
  ELSE
    UPDATE public.automation_event_outbox
      SET last_error = left(p_error, 500), updated_at = now(),
          available_at = now()
            + make_interval(secs => least(3600, 30 * (2 ^ greatest(a - 1, 0)))),
          subject = subject || jsonb_build_object('last_status', p_http)
      WHERE id = p_id;
  END IF;
END $$;

-- Admin requeue / legacy list / delivery log page: the one outbox.
CREATE OR REPLACE FUNCTION public.admin_outbound_requeue(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.automation_event_outbox;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.automation_event_outbox
   WHERE id = p_id AND subject ? 'outbound_delivery' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.subject ->> 'legacy_status' <> 'dead' THEN
    PERFORM public.wf_err('conflict');
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', attempts = 0, available_at = now(),
         last_error = NULL, processed_at = NULL, dead_at = NULL,
         subject = subject || jsonb_build_object('legacy_status', 'queued',
           'last_status', NULL, 'held_since', NULL, 'dead_at', NULL),
         updated_at = now()
   WHERE id = p_id;
  PERFORM public.log_audit_write('outbound_requeue', 'outbound_delivery',
    p_id::text, jsonb_build_object('status', 'dead'),
    jsonb_build_object('status', 'queued'), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'queued');
END $$;

CREATE OR REPLACE FUNCTION public.admin_outbound_deliveries(p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN coalesce((SELECT jsonb_agg(r ORDER BY r.created_at DESC) FROM (
    SELECT o.id, coalesce(d.label, o.subject ->> 'channel') AS destination,
           coalesce(d.kind, o.subject ->> 'kind') AS kind,
           o.subject ->> 'event' AS event,
           o.subject ->> 'legacy_status' AS status, o.attempts,
           (o.subject ->> 'last_status')::int AS last_status,
           o.last_error, o.created_at, o.processed_at AS sent_at,
           o.subject ->> 'channel' AS channel,
           o.subject ->> 'provider_message_id' AS provider_message_id,
           (o.subject ->> 'held_since')::timestamptz AS held_since
      FROM public.automation_event_outbox o
      LEFT JOIN public.outbound_destinations d
        ON d.id = CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
          THEN (o.subject ->> 'destination_id')::uuid END
     WHERE o.subject ? 'outbound_delivery'
     ORDER BY o.created_at DESC
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) r), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.admin_outbound_deliveries_page(p_limit integer, p_cursor text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 100), 1), 200); rows jsonb; nxt text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT coalesce(jsonb_agg(r ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb) INTO rows FROM (
    SELECT * FROM (
      SELECT o.id, coalesce(d.label, o.source) AS destination,
             coalesce(d.kind, o.subject ->> 'kind', o.source) AS kind,
             coalesce(o.subject ->> 'event', o.event) AS event,
             coalesce(o.subject ->> 'legacy_status',
               CASE o.status WHEN 'done' THEN 'sent' WHEN 'pending' THEN 'queued'
                 ELSE o.status END) AS status,
             o.attempts, (o.subject ->> 'last_status')::int AS last_status,
             o.last_error, o.created_at, o.processed_at AS sent_at
      FROM public.automation_event_outbox o
      LEFT JOIN public.outbound_destinations d
        ON d.id = CASE WHEN o.subject ->> 'destination_id' ~ '^[0-9a-f-]{36}$'
          THEN (o.subject ->> 'destination_id')::uuid END
      WHERE o.subject ? 'outbound_delivery'
         OR o.subject ? 'connector_delivery'
    ) all_rows
    WHERE p_cursor IS NULL OR (all_rows.created_at, all_rows.id) < (
      SELECT c.created_at, c.id FROM public.automation_event_outbox c
      WHERE c.id = p_cursor::uuid)
    ORDER BY all_rows.created_at DESC, all_rows.id DESC LIMIT lim) r;
  SELECT r ->> 'id' INTO nxt FROM jsonb_array_elements(rows) r
   ORDER BY (r ->> 'created_at')::timestamptz ASC LIMIT 1;
  RETURN jsonb_build_object('items', rows,
    'next_cursor', CASE WHEN jsonb_array_length(rows) = lim THEN nxt ELSE NULL END,
    'total', jsonb_array_length(rows));
END $$;

-- Dead-letter sweep, circuit defer, adaptive defer, suppression mark,
-- channel escalation count, manual DLQ replay: the one outbox.
CREATE OR REPLACE FUNCTION public.outbound_deadletter_auto() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := coalesce((SELECT value -> 'dead_letter' FROM public.settings
  WHERE key = 'integrations.global'), '{}'::jsonb);
  d record; n int := 0; delay_min int; cap int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION 'permission denied: outbound_deadletter_auto runs only as the signed outbound_send job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN RETURN 0; END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN 0; END IF;
  delay_min := least(greatest(coalesce((cfg ->> 'delay_minutes')::int, 60), 1), 10080);
  cap := least(greatest(coalesce((cfg ->> 'max_replays')::int, 3), 0), 10);
  FOR d IN
    SELECT o.id, o.subject ->> 'destination_id' AS destination_id,
           o.subject ->> 'channel' AS channel
      FROM public.automation_event_outbox o
     WHERE o.subject ? 'outbound_delivery'
       AND o.subject ->> 'legacy_status' = 'dead'
       AND coalesce((o.subject ->> 'requeues')::int, 0) < cap
       AND coalesce(o.dead_at, o.created_at)
           < now() - make_interval(mins => delay_min)
     ORDER BY coalesce(o.dead_at, o.created_at) LIMIT 100 FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.automation_event_outbox
       SET status = 'pending', attempts = 0, available_at = now(),
           last_error = NULL, processed_at = NULL, dead_at = NULL,
           subject = subject || jsonb_build_object('legacy_status', 'queued',
             'dead_at', NULL,
             'requeues', coalesce((subject ->> 'requeues')::int, 0) + 1),
           updated_at = now()
     WHERE id = d.id;
    PERFORM public.ext_audit('outbound_delivery_auto_requeued', 'outbound_delivery',
      d.id::text, NULL,
      jsonb_build_object('destination_id', d.destination_id, 'channel', d.channel,
        'delay_minutes', delay_min, 'max_replays', cap),
      'automatic dead-letter requeue');
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.integration_resilience_alert('Outbound dead letters auto-requeued',
      n || ' dead deliverie(s) were re-queued automatically.', '/settings/integrations');
  END IF;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.outbound_defer_adaptive(
  p_id uuid, p_seconds integer, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE wait_s int := least(greatest(coalesce(p_seconds, 30), 1), 86400);
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('outbound_send', 'integration_send') THEN
    RAISE EXCEPTION 'permission denied: adaptive defer runs only as a signed send job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.automation_event_outbox
     SET attempts = greatest(attempts - 1, 0),
         available_at = now() + make_interval(secs => wait_s),
         last_error = left(coalesce(p_error, 'rate_limited'), 300),
         subject = subject || jsonb_build_object('last_status', 429),
         updated_at = now()
   WHERE id = p_id AND subject ? 'outbound_delivery'
     AND subject ->> 'legacy_status' = 'queued';
  RETURN jsonb_build_object('deferred', FOUND, 'retry_after_seconds', wait_s);
END $$;

CREATE OR REPLACE FUNCTION public.outbound_mark_suppressed(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('outbound_send', 'connector_self_healing') THEN
    RAISE EXCEPTION 'permission denied: suppression mark runs only as a signed send job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'dead', last_error = 'suppressed', updated_at = now(),
         subject = subject || jsonb_build_object('legacy_status', 'blocked')
   WHERE id = p_id AND subject ? 'outbound_delivery'
     AND subject ->> 'legacy_status' = 'queued';
  RETURN jsonb_build_object('blocked', FOUND);
END $$;

CREATE OR REPLACE FUNCTION public.admin_dlq_replay(p_limit integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; cap int := least(greatest(coalesce(p_limit, 50), 1), 500); d record;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
          OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  FOR d IN SELECT id FROM public.automation_event_outbox
            WHERE subject ? 'outbound_delivery'
              AND subject ->> 'legacy_status' = 'dead'
            ORDER BY created_at LIMIT cap FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.automation_event_outbox
       SET status = 'pending', attempts = 0, available_at = now(),
           last_error = NULL, processed_at = NULL, dead_at = NULL,
           subject = subject || jsonb_build_object('legacy_status', 'queued',
             'dead_at', NULL),
           updated_at = now()
     WHERE id = d.id;
    n := n + 1;
  END LOOP;
  PERFORM public.ext_audit('outbound_dlq_replayed', 'outbound_delivery', NULL,
    NULL, jsonb_build_object('replayed', n, 'limit', cap), btrim(p_reason));
  RETURN jsonb_build_object('replayed', n);
END $$;

-- Full delete of a destination: outbox rows + any legacy rows + destination.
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

-- Patch every remaining door that named the legacy queue, in place and
-- asserted: enqueue doors call outbound_delivery_enqueue, immediate
-- email finishes call outbound_delivery_finish, counts/feedback/quiet/
-- circuit read and write the one outbox, and the automation drain and
-- replay never touch delivery rows (the outbound worker owns them).
DO $$
DECLARE item record; def text; n int;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.outbound_on_notification()',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, NEW.kind, NEW.id, pl)' || chr(10) || '    ON CONFLICT (destination_id, notification_id) DO NOTHING RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(d.id, NEW.kind, NEW.id, pl);'),
    ('public.outbound_on_notification()',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.outbound_on_notification()',
     'UPDATE public.outbound_deliveries SET status = ''dead'', attempts = 1, last_error = left(SQLERRM, 300) WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, false, SQLERRM);'),
    ('public.outbound_on_register_record()',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, k, gen_random_uuid(), pl) RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(d.id, k, gen_random_uuid(), pl);'),
    ('public.outbound_on_register_record()',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.gate_passed_scan(uuid)',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)' || chr(10) || '            VALUES (d.id, ''gate_passed'', eid, pl) RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(d.id, ''gate_passed'', eid, pl);'),
    ('public.gate_passed_scan(uuid)',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.admin_outbound_test(uuid,text)',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)' || chr(10) || '  VALUES (d.id, ''test'', gen_random_uuid(), jsonb_build_object(''event'', ''test'', ''title'', ''Test message'', ''at'', clock_timestamp()))' || chr(10) || '  RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(d.id, ''test'', gen_random_uuid(), jsonb_build_object(''event'', ''test'', ''title'', ''Test message'', ''at'', clock_timestamp()));'),
    ('public.admin_outbound_test(uuid,text)',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.admin_outbound_test(uuid,text)',
     'UPDATE public.outbound_deliveries SET status = ''dead'', attempts = 1, last_error = left(SQLERRM, 300) WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, false, SQLERRM);'),
    ('public.outbound_on_notification_recipient()',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, channel, recipient_id)' || chr(10) || '    VALUES (NULL, NEW.kind, NEW.id, pl, ch, NEW.user_id) ON CONFLICT DO NOTHING;',
     'PERFORM public.outbound_delivery_enqueue(NULL, NEW.kind, NEW.id, pl, ch, NEW.user_id);'),
    ('public.notif_enqueue_own_channels(uuid,text[])',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, channel, recipient_id)' || chr(10) || '    VALUES (NULL, nt.kind, nt.id, pl, ch, nt.user_id) ON CONFLICT DO NOTHING;' || chr(10) || '    GET DIAGNOSTICS c = ROW_COUNT;' || chr(10) || '    n := n + c;',
     'IF public.outbound_delivery_enqueue(NULL, nt.kind, nt.id, pl, ch, nt.user_id) IS NOT NULL THEN n := n + 1; END IF;'),
    ('public.attendance_on_punch()',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, ''attendance_punched'', gen_random_uuid(), pl) RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(d.id, ''attendance_punched'', gen_random_uuid(), pl);'),
    ('public.attendance_on_punch()',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.attendance_field_link_on_insert()',
     'DECLARE cfg jsonb := public.attendance_field_link_cfg(); out_range boolean; d record;',
     'DECLARE cfg jsonb := public.attendance_field_link_cfg(); out_range boolean; d record; did uuid;'),
    ('public.attendance_field_link_on_insert()',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)' || chr(10) || '        VALUES (d.id, ''attendance_field_linked'', gen_random_uuid(),',
     'did := public.outbound_delivery_enqueue(d.id, ''attendance_field_linked'', gen_random_uuid(),'),
    ('public.attendance_field_link_on_insert()',
     '''link'', ''/attendance''));',
     '''link'', ''/attendance''));'),
    ('public.attendance_field_link_on_insert()',
     '''outbound:'' || NEW.id::text, false, jsonb_build_object(''outbound_delivery'', NEW.id));',
     '''outbound:'' || did::text, false, jsonb_build_object(''outbound_delivery'', did));' || chr(10) || '          PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.bi_dataset_changed_emit(text)',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, k, gen_random_uuid(), pl) RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(d.id, k, gen_random_uuid(), pl);'),
    ('public.bi_dataset_changed_emit(text)',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.automation_flow_fire(uuid,text,text,jsonb)',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)' || chr(10) || '              VALUES (d.id, ''automation_flow'', gen_random_uuid(),',
     'did := public.outbound_delivery_enqueue(d.id, ''automation_flow'', gen_random_uuid(),'),
    ('public.automation_flow_fire(uuid,text,text,jsonb)',
     '''target'', p_target, ''subject'', subj, ''at'', clock_timestamp()))' || chr(10) || '              RETURNING id INTO did;',
     '''target'', p_target, ''subject'', subj, ''at'', clock_timestamp()));'),
    ('public.automation_flow_fire(uuid,text,text,jsonb)',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.steering_connect_alert_emit(uuid)',
     'INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, recipient_id)' || chr(10) || '    VALUES (dest.id, ''steering_decision'', al.id, pl, d.signed_by)' || chr(10) || '    ON CONFLICT (destination_id, notification_id) DO NOTHING' || chr(10) || '    RETURNING id INTO did;',
     'did := public.outbound_delivery_enqueue(dest.id, ''steering_decision'', al.id, pl, NULL, d.signed_by);'),
    ('public.steering_connect_alert_emit(uuid)',
     'SELECT id INTO did FROM public.outbound_deliveries' || chr(10) || '        WHERE destination_id = dest.id AND notification_id = al.id;',
     'SELECT id INTO did FROM public.automation_event_outbox' || chr(10) || '        WHERE subject ? ''outbound_delivery''' || chr(10) || '          AND subject ->> ''destination_id'' = dest.id::text' || chr(10) || '          AND subject ->> ''notification_id'' = al.id::text;'),
    ('public.steering_connect_alert_emit(uuid)',
     'UPDATE public.outbound_deliveries SET status = ''sent'', attempts = 1, sent_at = now() WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, true, NULL);'),
    ('public.steering_connect_alert_emit(uuid)',
     'UPDATE public.outbound_deliveries SET status = ''dead'', attempts = 1,' || chr(10) || '            last_error = left(SQLERRM, 300) WHERE id = did;',
     'PERFORM public.outbound_delivery_finish(did, false, SQLERRM);'),
    ('public.outbound_overview_json()',
     '''queued'', (SELECT count(*) FROM public.outbound_deliveries q WHERE q.destination_id = d.id AND q.status = ''queued''),',
     '''queued'', (SELECT count(*) FROM public.automation_event_outbox q WHERE q.subject ? ''outbound_delivery'' AND q.subject ->> ''destination_id'' = d.id::text AND q.subject ->> ''legacy_status'' = ''queued''),'),
    ('public.outbound_overview_json()',
     '''dead'', (SELECT count(*) FROM public.outbound_deliveries q WHERE q.destination_id = d.id AND q.status = ''dead''))',
     '''dead'', (SELECT count(*) FROM public.automation_event_outbox q WHERE q.subject ? ''outbound_delivery'' AND q.subject ->> ''destination_id'' = d.id::text AND q.subject ->> ''legacy_status'' = ''dead''))'),
    ('public.outbound_channels_json()',
     '''queued'', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = ''queued'' AND l.held_since IS NULL),',
     '''queued'', (SELECT count(*) FROM public.automation_event_outbox l WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''channel'' = c.channel AND l.subject ->> ''legacy_status'' = ''queued'' AND l.subject ->> ''held_since'' IS NULL),'),
    ('public.outbound_channels_json()',
     '''held'', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = ''queued'' AND l.held_since IS NOT NULL),',
     '''held'', (SELECT count(*) FROM public.automation_event_outbox l WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''channel'' = c.channel AND l.subject ->> ''legacy_status'' = ''queued'' AND l.subject ->> ''held_since'' IS NOT NULL),'),
    ('public.outbound_channels_json()',
     '''sent_24h'', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = ''sent'' AND l.sent_at > now() - interval ''24 hours''),',
     '''sent_24h'', (SELECT count(*) FROM public.automation_event_outbox l WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''channel'' = c.channel AND l.subject ->> ''legacy_status'' = ''sent'' AND l.processed_at > now() - interval ''24 hours''),'),
    ('public.outbound_channels_json()',
     '''dead_24h'', (SELECT count(*) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.status = ''dead'' AND l.created_at > now() - interval ''24 hours''),',
     '''dead_24h'', (SELECT count(*) FROM public.automation_event_outbox l WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''channel'' = c.channel AND l.subject ->> ''legacy_status'' = ''dead'' AND l.created_at > now() - interval ''24 hours''),'),
    ('public.outbound_channels_json()',
     '''last_error'', (SELECT left(l.last_error, 200) FROM public.outbound_deliveries l WHERE l.channel = c.channel AND l.last_error IS NOT NULL ORDER BY l.created_at DESC LIMIT 1))',
     '''last_error'', (SELECT left(l.last_error, 200) FROM public.automation_event_outbox l WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''channel'' = c.channel AND l.last_error IS NOT NULL ORDER BY l.created_at DESC LIMIT 1))'),
    ('public.outbound_channel_failure_escalate(uuid,text,text)',
     'SELECT count(*) INTO dead_n FROM public.outbound_deliveries' || chr(10) || '   WHERE channel = p_channel AND status = ''dead'' AND created_at > now() - interval ''24 hours'';',
     'SELECT count(*) INTO dead_n FROM public.automation_event_outbox' || chr(10) || '   WHERE subject ? ''outbound_delivery'' AND subject ->> ''channel'' = p_channel' || chr(10) || '     AND subject ->> ''legacy_status'' = ''dead'' AND created_at > now() - interval ''24 hours'';'),
    ('public.integration_circuit_defer(text,uuid,integer)',
     'UPDATE public.outbound_deliveries' || chr(10) || '       SET attempts = greatest(attempts - 1, 0), next_attempt_at = now() + make_interval(secs => wait_s),' || chr(10) || '           last_error = ''circuit_open''' || chr(10) || '     WHERE id = p_id AND status = ''queued'';',
     'UPDATE public.automation_event_outbox' || chr(10) || '       SET attempts = greatest(attempts - 1, 0), available_at = now() + make_interval(secs => wait_s),' || chr(10) || '           last_error = ''circuit_open'', updated_at = now()' || chr(10) || '     WHERE id = p_id AND subject ? ''outbound_delivery''' || chr(10) || '       AND subject ->> ''legacy_status'' = ''queued'';'),
    ('public.outbound_record_feedback(text,text,text,text,text,text,text,text,text)',
     'UPDATE public.outbound_deliveries d SET status = ''blocked'', last_error = ''suppressed''' || chr(10) || '      FROM public.outbound_destinations dst' || chr(10) || '     WHERE dst.id = d.destination_id AND d.status = ''queued''' || chr(10) || '       AND coalesce(d.channel, dst.kind) = p_channel',
     'UPDATE public.automation_event_outbox d SET status = ''dead'', last_error = ''suppressed'',' || chr(10) || '           subject = d.subject || jsonb_build_object(''legacy_status'', ''blocked''), updated_at = now()' || chr(10) || '      FROM public.outbound_destinations dst' || chr(10) || '     WHERE d.subject ? ''outbound_delivery''' || chr(10) || '       AND dst.id::text = d.subject ->> ''destination_id''' || chr(10) || '       AND d.subject ->> ''legacy_status'' = ''queued''' || chr(10) || '       AND coalesce(d.subject ->> ''channel'', dst.kind) = p_channel'),
    ('public.outbound_suppression_overview()',
     '''blocked_deliveries'', (SELECT count(*) FROM public.outbound_deliveries WHERE status = ''blocked''),',
     '''blocked_deliveries'', (SELECT count(*) FROM public.automation_event_outbox WHERE subject ? ''outbound_delivery'' AND subject ->> ''legacy_status'' = ''blocked''),'),
    ('public.outbound_suppression_overview()',
     '''dead_deliveries'', (SELECT count(*) FROM public.outbound_deliveries WHERE status = ''dead''))',
     '''dead_deliveries'', (SELECT count(*) FROM public.automation_event_outbox WHERE subject ? ''outbound_delivery'' AND subject ->> ''legacy_status'' = ''dead''))'),
    ('public.connector_health_overview()',
     '''queued'', (SELECT count(*) FROM public.outbound_deliveries d WHERE d.channel = ch.channel AND d.status = ''queued''),',
     '''queued'', (SELECT count(*) FROM public.automation_event_outbox d WHERE d.subject ? ''outbound_delivery'' AND d.subject ->> ''channel'' = ch.channel AND d.subject ->> ''legacy_status'' = ''queued''),'),
    ('public.connector_health_overview()',
     '''dead'', (SELECT count(*) FROM public.outbound_deliveries d WHERE d.channel = ch.channel AND d.status = ''dead''),',
     '''dead'', (SELECT count(*) FROM public.automation_event_outbox d WHERE d.subject ? ''outbound_delivery'' AND d.subject ->> ''channel'' = ch.channel AND d.subject ->> ''legacy_status'' = ''dead''),'),
    ('public.connector_health_overview()',
     '''blocked'', (SELECT count(*) FROM public.outbound_deliveries d WHERE d.channel = ch.channel AND d.status = ''blocked''))',
     '''blocked'', (SELECT count(*) FROM public.automation_event_outbox d WHERE d.subject ? ''outbound_delivery'' AND d.subject ->> ''channel'' = ch.channel AND d.subject ->> ''legacy_status'' = ''blocked''))'),
    ('public.connector_health_overview()',
     '''outbound_dead'', (SELECT count(*) FROM public.outbound_deliveries WHERE status = ''dead''),',
     '''outbound_dead'', (SELECT count(*) FROM public.automation_event_outbox WHERE subject ? ''outbound_delivery'' AND subject ->> ''legacy_status'' = ''dead''),'),
    ('public.connector_health_overview()',
     '''outbound_blocked'', (SELECT count(*) FROM public.outbound_deliveries WHERE status = ''blocked'')),',
     '''outbound_blocked'', (SELECT count(*) FROM public.automation_event_outbox WHERE subject ? ''outbound_delivery'' AND subject ->> ''legacy_status'' = ''blocked'')),'),
    ('public.notif_quiet_tick(timestamptz)',
     'SELECT l.recipient_id AS user_id, count(DISTINCT l.notification_id)::integer AS held_n' || chr(10) || '      FROM public.outbound_deliveries l',
     'SELECT (l.subject ->> ''recipient_id'')::uuid AS user_id,' || chr(10) || '             count(DISTINCT l.subject ->> ''notification_id'')::integer AS held_n' || chr(10) || '      FROM public.automation_event_outbox l'),
    ('public.notif_quiet_tick(timestamptz)',
     'JOIN public.users x ON x.id = l.recipient_id AND x.status = ''active'' AND x.deleted_at IS NULL AND NOT x.is_break_glass' || chr(10) || '      WHERE l.status = ''queued'' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL AND l.recipient_id IS NOT NULL' || chr(10) || '        AND NOT public.notif_kind_mandatory(l.event) AND NOT public.notif_user_quiet(l.recipient_id, p_now)' || chr(10) || '      GROUP BY l.recipient_id HAVING count(DISTINCT l.notification_id) >= 2',
     'JOIN public.users x ON x.id::text = l.subject ->> ''recipient_id'' AND x.status = ''active'' AND x.deleted_at IS NULL AND NOT x.is_break_glass' || chr(10) || '      WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''legacy_status'' = ''queued'' AND l.subject ->> ''held_since'' IS NOT NULL AND l.subject ->> ''destination_id'' IS NULL AND l.subject ->> ''channel'' IS NOT NULL AND l.subject ->> ''recipient_id'' IS NOT NULL' || chr(10) || '        AND NOT public.notif_kind_mandatory(l.subject ->> ''event'') AND NOT public.notif_user_quiet((l.subject ->> ''recipient_id'')::uuid, p_now)' || chr(10) || '      GROUP BY l.subject ->> ''recipient_id'' HAVING count(DISTINCT l.subject ->> ''notification_id'') >= 2'),
    ('public.notif_quiet_tick(timestamptz)',
     'FROM (SELECT l.event, count(DISTINCT l.notification_id) AS c FROM public.outbound_deliveries l' || chr(10) || '             WHERE l.recipient_id = u.user_id AND l.status = ''queued'' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL' || chr(10) || '               AND NOT public.notif_kind_mandatory(l.event) GROUP BY l.event) k',
     'FROM (SELECT l.subject ->> ''event'' AS event, count(DISTINCT l.subject ->> ''notification_id'') AS c FROM public.automation_event_outbox l' || chr(10) || '             WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''recipient_id'' = u.user_id::text AND l.subject ->> ''legacy_status'' = ''queued'' AND l.subject ->> ''held_since'' IS NOT NULL AND l.subject ->> ''destination_id'' IS NULL AND l.subject ->> ''channel'' IS NOT NULL' || chr(10) || '               AND NOT public.notif_kind_mandatory(l.subject ->> ''event'') GROUP BY l.subject ->> ''event'') k'),
    ('public.notif_quiet_tick(timestamptz)',
     'UPDATE public.outbound_deliveries l SET status = ''blocked'', held_since = NULL, last_error = ''merged into the quiet-time summary''' || chr(10) || '       WHERE l.recipient_id = u.user_id AND l.status = ''queued'' AND l.held_since IS NOT NULL AND l.destination_id IS NULL AND l.channel IS NOT NULL AND NOT public.notif_kind_mandatory(l.event);',
     'UPDATE public.automation_event_outbox l SET status = ''dead'', last_error = ''merged into the quiet-time summary'',' || chr(10) || '             subject = l.subject || jsonb_build_object(''legacy_status'', ''blocked'', ''held_since'', NULL), updated_at = now()' || chr(10) || '       WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''recipient_id'' = u.user_id::text AND l.subject ->> ''legacy_status'' = ''queued'' AND l.subject ->> ''held_since'' IS NOT NULL AND l.subject ->> ''destination_id'' IS NULL AND l.subject ->> ''channel'' IS NOT NULL AND NOT public.notif_kind_mandatory(l.subject ->> ''event'');'),
    ('public.notif_quiet_tick(timestamptz)',
     'AND NOT EXISTS (SELECT 1 FROM public.outbound_deliveries l WHERE l.notification_id = x.id AND l.destination_id IS NULL)',
     'AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox l WHERE l.subject ? ''outbound_delivery'' AND l.subject ->> ''notification_id'' = x.id::text AND l.subject ->> ''destination_id'' IS NULL)'),
    ('public.automation_outbox_drain(integer)',
     'SELECT x.id, x.seq, x.source, x.event FROM public.automation_event_outbox x' || chr(10) || '      WHERE x.status = ''dead''',
     'SELECT x.id, x.seq, x.source, x.event FROM public.automation_event_outbox x' || chr(10) || '      WHERE x.status = ''dead''' || chr(10) || '        AND NOT (x.subject ? ''outbound_delivery'')' || chr(10) || '        AND NOT (x.subject ? ''connector_delivery'') AND NOT (x.subject ? ''connector_retry'')'),
    ('public.automation_outbox_drain(integer)',
     'WHERE x.status = ''pending'' AND x.available_at <= now()' || chr(10) || '       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e',
     'WHERE x.status = ''pending'' AND x.available_at <= now()' || chr(10) || '       AND NOT (x.subject ? ''outbound_delivery'')' || chr(10) || '       AND NOT (x.subject ? ''connector_delivery'') AND NOT (x.subject ? ''connector_retry'')' || chr(10) || '       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e'),
    ('public.automation_outbox_drain(integer)',
     'SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x' || chr(10) || '   WHERE x.status = ''pending'' AND x.available_at <= now()',
     'SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x' || chr(10) || '   WHERE x.status = ''pending'' AND x.available_at <= now()' || chr(10) || '     AND NOT (x.subject ? ''outbound_delivery'')' || chr(10) || '     AND NOT (x.subject ? ''connector_delivery'') AND NOT (x.subject ? ''connector_retry'')'),
    ('public.admin_automation_event_replay(bigint,text)',
     'IF o.status <> ''dead'' THEN',
     'IF o.subject ? ''outbound_delivery'' OR o.subject ? ''connector_delivery'' OR o.subject ? ''connector_retry'' THEN' || chr(10) || '    RETURN jsonb_build_object(''status'', ''not_automation_event'', ''seq'', p_seq);' || chr(10) || '  END IF;' || chr(10) || '  IF o.status <> ''dead'' THEN')
  ) AS t(sig, old, new)
  LOOP
    IF to_regprocedure(item.sig) IS NULL THEN CONTINUE; END IF;
    def := pg_get_functiondef(item.sig::regprocedure);
    IF position(item.new IN def) > 0 THEN CONTINUE; END IF;
    n := (length(def) - length(replace(def, item.old, ''))) / length(item.old);
    IF n <> 1 THEN
      RAISE EXCEPTION '9999891 patch %: anchor found % times, expected 1', item.sig, n;
    END IF;
    EXECUTE replace(def, item.old, item.new);
  END LOOP;
END $$;


-- ---------------------------------------------------------------------
-- Independent-audit completion (packages 2/3/4/51).
-- Package 51: seven independent connection kinds. The legacy
-- extra_messaging row stays readable; each provider also has its own
-- row, sealed envelope, proof, switch and delete lifecycle.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  extra text[] := ARRAY['extra_discord', 'extra_mattermost', 'extra_rocket_chat',
    'extra_webex', 'extra_jitsi', 'extra_viber', 'extra_signal'];
  c record; m text[]; k text; d text; ord int := 25;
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
  FOREACH k IN ARRAY extra LOOP
    IF NOT (k = ANY(kinds)) THEN kinds := array_append(kinds, k); END IF;
  END LOOP;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(x), ', ') FROM unnest(kinds) AS x));
  -- Settings list + save door learn the seven kinds (additive patch).
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  FOREACH k IN ARRAY extra LOOP
    IF position(quote_literal(k) IN d) = 0 THEN
      IF position('(''extra_messaging'', 24)' IN d) > 0 THEN
        d := replace(d, '(''extra_messaging'', 24)',
          '(''extra_messaging'', 24), (' || quote_literal(k) || ', ' || ord || ')');
      ELSIF position('(''release'', 5)' IN d) > 0 THEN
        d := replace(d, '(''release'', 5)',
          '(''release'', 5), (' || quote_literal(k) || ', ' || ord || ')');
      ELSE
        RAISE EXCEPTION 'ext_settings_json: no anchor to add %', k;
      END IF;
    END IF;
    ord := ord + 1;
  END LOOP;
  EXECUTE d;
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  FOREACH k IN ARRAY extra LOOP
    IF position(quote_literal(k) IN d) = 0 THEN
      IF position('''extra_messaging''' IN d) > 0 THEN
        d := replace(d, '''extra_messaging''', '''extra_messaging'', ' || quote_literal(k));
      ELSIF position('''scim''' IN d) > 0 THEN
        d := replace(d, '''scim''', quote_literal(k) || ', ''scim''');
      ELSE
        RAISE EXCEPTION 'ext_setting_save: no anchor to add %', k;
      END IF;
    END IF;
  END LOOP;
  EXECUTE d;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      '{"enabled": false, "tab": 2}'::jsonb, 'ext_setting_save',
      '/settings/integrations/external',
      x.label || ' independent extra-messaging connection (package 51), catalogue tab 2. Off by default; sealed secret and webhook secret only.',
      'teams/zoom/meet/messaging audit completion (9999891)', now(), ARRAY['global'],
      '{"required_keys":["enabled","tab"]}'::jsonb,
      jsonb_build_object('control', 'json', 'section', 'integrations/messaging', 'tab', 2,
        'label_en', x.label, 'label_ar', x.label_ar, 'order', x.ord),
      '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
      jsonb_build_array(
        jsonb_build_object('surface', 'web', 'route', '/admin/settings/integrations/external', 'en', x.label || ' settings', 'ar', 'إعدادات ' || x.label_ar),
        jsonb_build_object('surface', 'report', 'route', '/reports', 'en', 'Connector report', 'ar', 'تقرير الموصلات'),
        jsonb_build_object('surface', 'mobile', 'route', 'connector-status', 'en', x.label || ' status', 'ar', 'حالة ' || x.label_ar))
    FROM (VALUES
      ('extra_discord', 'Discord', 'ديسكورد', 205),
      ('extra_mattermost', 'Mattermost', 'ماتيرموست', 206),
      ('extra_rocket_chat', 'Rocket.Chat', 'روكيت تشات', 207),
      ('extra_webex', 'Webex', 'ويبكس', 208),
      ('extra_jitsi', 'Jitsi Meet', 'جيتسي ميت', 209),
      ('extra_viber', 'Viber', 'فايبر', 210),
      ('extra_signal', 'Signal', 'سيجنال', 211)
    ) AS x(kind, label, label_ar, ord)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- Full delete also removes the intfw mirror and every inbound source/key
-- linked to the connection (never merely disables them).
CREATE OR REPLACE FUNCTION public.connector_connection_delete(p_kind text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; total int := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind NOT IN ('teams', 'zoom', 'google_meet', 'extra_messaging',
      'extra_discord', 'extra_mattermost', 'extra_rocket_chat', 'extra_webex',
      'extra_jitsi', 'extra_viber', 'extra_signal') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF to_regclass('public.inbound_keys') IS NOT NULL
     AND to_regclass('public.inbound_sources') IS NOT NULL THEN
    DELETE FROM public.inbound_keys k USING public.inbound_sources s
     WHERE k.source_id = s.id AND s.connection_key = p_kind;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    DELETE FROM public.inbound_sources WHERE connection_key = p_kind;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END IF;
  DELETE FROM public.intfw_webhook_subscriptions WHERE connection_key = p_kind;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  IF to_regclass('public.intfw_connections') IS NOT NULL THEN
    DELETE FROM public.intfw_connections WHERE key = p_kind;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END IF;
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
  DELETE FROM public.automation_event_outbox
   WHERE source = p_kind
      OR (p_kind = 'extra_messaging' AND source LIKE 'extra\_%');
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  DELETE FROM public.ext_integration_settings WHERE kind = p_kind;
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  PERFORM public.log_audit_write('connector_connection_delete', 'ext_integration_setting',
    p_kind, jsonb_build_object('kind', p_kind),
    jsonb_build_object('deleted', true, 'rows_deleted', total), btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'kind', p_kind, 'rows_deleted', total);
END $$;

-- Framework delete: inbound keys/sources are deleted with the connection.
CREATE OR REPLACE FUNCTION public.intfw_connection_delete(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE; before jsonb;
  inbound_keys_deleted integer := 0; inbound_sources_deleted integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.intfw_connections WHERE key = p_key FOR UPDATE;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  before := public.intfw_connection_json(cur);
  IF to_regclass('public.inbound_keys') IS NOT NULL
     AND to_regclass('public.inbound_sources') IS NOT NULL THEN
    DELETE FROM public.inbound_keys k USING public.inbound_sources s
     WHERE k.source_id = s.id AND s.connection_key = cur.key;
    GET DIAGNOSTICS inbound_keys_deleted = ROW_COUNT;
    DELETE FROM public.inbound_sources WHERE connection_key = cur.key;
    GET DIAGNOSTICS inbound_sources_deleted = ROW_COUNT;
  END IF;
  DELETE FROM public.intfw_connections WHERE id = cur.id;
  PERFORM public.ext_audit('intfw_connection_deleted', 'intfw_connection', cur.key, before,
    jsonb_build_object('key', cur.key, 'deleted', true,
      'inbound_keys_deleted', inbound_keys_deleted,
      'inbound_sources_deleted', inbound_sources_deleted), btrim(p_reason));
  RETURN jsonb_build_object('key', cur.key, 'deleted', true,
    'inbound_keys_deleted', inbound_keys_deleted,
    'inbound_sources_deleted', inbound_sources_deleted);
END $$;

-- Zoom work queue on the ONE automation_event_outbox: existing
-- zoom_sync_queue rows migrate with every field, triggers enqueue the
-- outbox, claim/mark keep their contract, and a direct legacy insert is
-- redirected. The legacy table stays empty (compatibility only).
CREATE OR REPLACE FUNCTION public.zoom_queue_enqueue(
  p_kind text, p_meeting uuid, p_decision uuid, p_payload jsonb, p_dedup text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, available_at)
  VALUES ('zoom-queue:' || left(p_dedup, 180), 'zoom', 'queue_' || p_kind,
    jsonb_build_object('connector_delivery', true, 'zoom_queue', true,
      'kind', p_kind, 'connect_meeting_id', p_meeting, 'decision_id', p_decision,
      'payload', coalesce(p_payload, '{}'::jsonb), 'dedup_key', p_dedup,
      'queue_status', 'queued', 'note', NULL),
    'zoom-queue:' || left(p_dedup, 180), 'pending', 0, now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = 'pending', attempts = 0, available_at = now(), last_error = NULL,
        processed_at = NULL, updated_at = now(),
        subject = EXCLUDED.subject
    WHERE public.automation_event_outbox.status = 'dead'
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.automation_event_outbox
     WHERE dedupe_key = 'zoom-queue:' || left(p_dedup, 180);
  END IF;
  RETURN v_id;
END $$;
DO $$
BEGIN
  IF to_regclass('public.zoom_sync_queue') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, created_at, updated_at, processed_at)
    SELECT q.id, 'zoom-queue:' || left(q.dedup_key, 180), 'zoom', 'queue_' || q.kind,
      jsonb_build_object('connector_delivery', true, 'zoom_queue', true,
        'kind', q.kind, 'connect_meeting_id', q.connect_meeting_id,
        'decision_id', q.decision_id, 'payload', q.payload,
        'dedup_key', q.dedup_key,
        'queue_status', CASE q.status WHEN 'processing' THEN 'queued' ELSE q.status END,
        'note', q.note, 'claimed_at', q.claimed_at),
      'zoom-queue:' || left(q.dedup_key, 180),
      CASE q.status WHEN 'processed' THEN 'done' WHEN 'failed' THEN 'dead' ELSE 'pending' END,
      q.attempts, coalesce(q.next_attempt_at, now()), q.note,
      q.created_at, now(), q.processed_at
    FROM public.zoom_sync_queue q
    ON CONFLICT (dedupe_key) DO NOTHING;
    DELETE FROM public.zoom_sync_queue;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.zoom_queue_redirect() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.zoom_queue_enqueue(NEW.kind, NEW.connect_meeting_id,
    NEW.decision_id, NEW.payload, NEW.dedup_key);
  RETURN NULL;
END $$;
DO $$ BEGIN
  IF to_regclass('public.zoom_sync_queue') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS zz_zoom_queue_redirect ON public.zoom_sync_queue;
    CREATE TRIGGER zz_zoom_queue_redirect BEFORE INSERT ON public.zoom_sync_queue
      FOR EACH ROW EXECUTE FUNCTION public.zoom_queue_redirect();
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.zoom_queue_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.ext_require_enabled('zoom');
  PERFORM public.zoom_require_write_or_job();
  WITH picked AS (
      SELECT id FROM public.automation_event_outbox
       WHERE subject ? 'zoom_queue' AND status = 'pending' AND available_at <= now()
       ORDER BY created_at
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
       FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE public.automation_event_outbox o
         SET available_at = now() + interval '15 minutes', updated_at = now(),
             subject = o.subject || jsonb_build_object('queue_status', 'processing',
               'claimed_at', now())
        FROM picked WHERE o.id = picked.id
      RETURNING o.*)
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.subject ->> 'kind',
        'connect_meeting_id', c.subject ->> 'connect_meeting_id',
        'decision_id', c.subject ->> 'decision_id',
        'payload', c.subject -> 'payload', 'status', 'processing',
        'dedup_key', c.subject ->> 'dedup_key',
        'attempts', c.attempts, 'created_at', c.created_at)
        ORDER BY c.created_at)
      INTO items FROM claimed c;
  RETURN jsonb_build_object('items', COALESCE(items, '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION public.zoom_queue_mark(p_id uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.automation_event_outbox%ROWTYPE;
BEGIN
  PERFORM public.zoom_require_write_or_job();
  IF p_status NOT IN ('processed', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.automation_event_outbox SET
    attempts = CASE WHEN p_status = 'failed' THEN attempts + 1 ELSE attempts END,
    status = CASE WHEN p_status = 'processed' THEN 'done'
                  WHEN attempts + 1 < 5 THEN 'pending' ELSE 'dead' END,
    available_at = CASE WHEN p_status = 'failed' AND attempts + 1 < 5
      THEN now() + (interval '30 seconds' * power(2, attempts)) ELSE now() END,
    last_error = CASE WHEN p_status = 'failed' THEN left(p_note, 500) ELSE NULL END,
    processed_at = CASE WHEN p_status = 'processed' OR attempts + 1 >= 5 THEN now() ELSE NULL END,
    updated_at = now(),
    subject = subject || jsonb_build_object(
      'queue_status', CASE WHEN p_status = 'processed' THEN 'processed'
                           WHEN attempts + 1 < 5 THEN 'queued' ELSE 'failed' END,
      'note', p_note)
   WHERE id = p_id AND subject ? 'zoom_queue' AND status = 'pending'
  RETURNING * INTO row;
  IF NOT FOUND THEN
    SELECT * INTO row FROM public.automation_event_outbox
     WHERE id = p_id AND subject ? 'zoom_queue';
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    RETURN jsonb_build_object('id', row.id, 'kind', row.subject ->> 'kind',
      'status', row.subject ->> 'queue_status', 'note', row.subject ->> 'note',
      'duplicate', true);
  END IF;
  PERFORM public.ext_audit('zoom_queue_mark', 'automation_event_outbox', row.id::text, NULL,
    jsonb_build_object('kind', row.subject ->> 'kind',
      'status', row.subject ->> 'queue_status', 'attempts', row.attempts),
    'Zoom queue result.');
  RETURN jsonb_build_object('id', row.id, 'kind', row.subject ->> 'kind',
    'status', row.subject ->> 'queue_status', 'note', row.subject ->> 'note',
    'attempts', row.attempts,
    'next_attempt_at', CASE WHEN row.status = 'pending' THEN row.available_at END,
    'retry_scheduled', row.status = 'pending' AND p_status = 'failed');
END $$;
-- Zoom enqueue triggers write the one outbox.
CREATE OR REPLACE FUNCTION public.zoom_enqueue_meeting() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF NEW.provider = 'zoom' AND NEW.status = 'scheduled' AND NEW.join_url IS NULL
     AND public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'auto_create_on_meeting')::boolean, false) THEN
      PERFORM public.zoom_queue_enqueue('create_meeting', NEW.id, NULL,
        jsonb_build_object('topic', NEW.title, 'agenda', NEW.body,
          'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at),
        'create:' || NEW.id::text);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.zoom_enqueue_decision() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; v_steering boolean := false;
BEGIN
  IF to_regclass('public.steering_meeting_links') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.steering_meeting_links '
      || 'WHERE meeting_id = $1 AND status IN (''linked'', ''completed''))'
      INTO v_steering USING NEW.meeting_id;
    IF v_steering THEN RETURN NEW; END IF;
  END IF;
  IF public.ext_enabled('zoom') THEN
    SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'zoom';
    IF COALESCE((cfg->>'decision_notify')::boolean, false) THEN
      PERFORM public.zoom_queue_enqueue('decision_link', NEW.meeting_id, NEW.id,
        jsonb_build_object('decision', NEW.body, 'position', NEW.position),
        'decision:' || NEW.id::text);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.zoom_enqueue_existing() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m record;
BEGIN
  IF NEW.kind = 'zoom' AND NEW.enabled
     AND COALESCE((NEW.config->>'auto_create_on_meeting')::boolean, false) THEN
    FOR m IN SELECT * FROM public.connect_meetings
      WHERE provider = 'zoom' AND status = 'scheduled' AND join_url IS NULL
        AND starts_at > now() - interval '1 day' LOOP
      PERFORM public.zoom_queue_enqueue('create_meeting', m.id, NULL,
        jsonb_build_object('topic', m.title, 'agenda', m.body,
          'starts_at', m.starts_at, 'ends_at', m.ends_at),
        'create:' || m.id::text);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
-- zoom_meetings_json queue section reads the one outbox.
DO $$
DECLARE d text;
BEGIN
  IF to_regprocedure('public.zoom_meetings_json()') IS NOT NULL THEN
    d := pg_get_functiondef('public.zoom_meetings_json()'::regprocedure);
    IF position('zoom_queue' IN d) = 0 THEN
      d := replace(d,
        'FROM (SELECT * FROM public.zoom_sync_queue WHERE status = ''queued''',
        'FROM (SELECT id, subject ->> ''kind'' AS kind,'
        || ' (subject ->> ''connect_meeting_id'')::uuid AS connect_meeting_id,'
        || ' (subject ->> ''decision_id'')::uuid AS decision_id,'
        || ' subject -> ''payload'' AS payload,'
        || ' subject ->> ''queue_status'' AS status, subject ->> ''note'' AS note,'
        || ' created_at FROM public.automation_event_outbox'
        || ' WHERE subject ? ''zoom_queue'' AND status = ''pending''');
      EXECUTE d;
    END IF;
  END IF;
END $$;

-- Actual connector retry/DLQ worker doors (Meet + extra messaging):
-- a failed provider call is a pending outbox row the retry worker claims
-- and re-executes; after 5 attempts it is dead-lettered, never dropped.
CREATE OR REPLACE FUNCTION public.connector_retry_record(
  p_kind text, p_action text, p_subject jsonb, p_dedupe text,
  p_attempt integer, p_delay_seconds integer, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_id uuid; v_status text;
BEGIN
  v_status := CASE WHEN coalesce(p_attempt, 1) >= 5 THEN 'dead' ELSE 'pending' END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, last_error, processed_at)
  VALUES (left(p_dedupe, 200), p_kind, left(p_action, 60),
    coalesce(p_subject, '{}'::jsonb)
      || '{"connector_delivery": true, "connector_retry": true}'::jsonb,
    left(p_dedupe, 200), v_status, greatest(coalesce(p_attempt, 1), 0),
    now() + make_interval(secs => least(greatest(coalesce(p_delay_seconds, 0), 0), 3600)),
    left(p_error, 500), CASE WHEN v_status = 'dead' THEN now() END)
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, last_error = EXCLUDED.last_error,
        subject = EXCLUDED.subject, processed_at = EXCLUDED.processed_at,
        updated_at = now()
    WHERE public.automation_event_outbox.status <> 'done'
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', v_status,
    'retry_scheduled', v_status = 'pending');
END $$;
CREATE OR REPLACE FUNCTION public.connector_retry_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_retry' THEN
    RAISE EXCEPTION 'permission denied: connector retry runs only as its signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH picked AS (
      SELECT id FROM public.automation_event_outbox
       WHERE subject ? 'connector_retry' AND status = 'pending'
         AND available_at <= now()
       ORDER BY available_at
       LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
       FOR UPDATE SKIP LOCKED),
    claimed AS (
      UPDATE public.automation_event_outbox o
         SET available_at = now() + interval '15 minutes', updated_at = now()
        FROM picked WHERE o.id = picked.id
      RETURNING o.*)
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'source', c.source,
        'event', c.event, 'subject', c.subject, 'attempts', c.attempts,
        'dedupe_key', c.dedupe_key) ORDER BY c.available_at)
      INTO items FROM claimed c;
  RETURN jsonb_build_object('items', COALESCE(items, '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION public.connector_retry_done(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_retry' THEN
    RAISE EXCEPTION 'permission denied: connector retry runs only as its signed job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'done', processed_at = now(), updated_at = now(), last_error = NULL
   WHERE id = p_id AND subject ? 'connector_retry';
  RETURN jsonb_build_object('done', FOUND);
END $$;
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active)
VALUES ('connector_retry', 'Connector retry / dead-letter worker',
        'عامل إعادة محاولة الموصلات', 'minutes', true)
ON CONFLICT (code) DO UPDATE SET is_active = true;

-- Teams Graph inbound: clientState is stripped before storage and the
-- mapped local fields are applied to the named register record (only
-- active, non-derived fields; conflict policy honoured by the caller
-- dedupe), so a Graph notification changes local data, not just a log.
DO $$
DECLARE d text;
BEGIN
  IF to_regprocedure('public.teams_event_inbound(jsonb)') IS NOT NULL THEN
    d := pg_get_functiondef('public.teams_event_inbound(jsonb)'::regprocedure);
    IF position('local_fields' IN d) = 0 THEN
      d := replace(d, 'COALESCE(p_json->''payload'', ''{}''::jsonb))',
        '(COALESCE(p_json->''payload'', ''{}''::jsonb) - ''clientState''))');
      d := replace(d,
        '  UPDATE public.teams_messages SET status = ''processed'', note = v_note, processed_at = now()',
        '  IF v_entity = ''record'' AND v_local IS NOT NULL'
        || ' AND jsonb_typeof(p_json->''local_fields'') = ''object'''
        || ' AND p_json->''local_fields'' <> ''{}''::jsonb THEN'
        || ' UPDATE public.register_records r SET'
        || ' data = coalesce(r.data, ''{}''::jsonb) || ('
        || '   SELECT coalesce(jsonb_object_agg(k, v), ''{}''::jsonb)'
        || '   FROM jsonb_each(p_json->''local_fields'') AS f(k, v)'
        || '   WHERE EXISTS (SELECT 1 FROM public.register_fields rf'
        || '     WHERE rf.register_key = r.register_key AND rf.code = f.k'
        || '       AND rf.is_active AND NOT rf.derived)),'
        || ' version = r.version + 1, updated_at = now()'
        || ' WHERE r.id::text = v_local AND r.voided_at IS NULL;'
        || ' GET DIAGNOSTICS n = ROW_COUNT;'
        || ' IF n > 0 THEN v_note := v_note || ''; local fields applied''; END IF;'
        || ' END IF;'
        || chr(10)
        || '  UPDATE public.teams_messages SET status = ''processed'', note = v_note, processed_at = now()');
      d := replace(d, 'DECLARE' || chr(10) || '  ev public.teams_messages%ROWTYPE;',
        'DECLARE' || chr(10) || '  ev public.teams_messages%ROWTYPE;' || chr(10) || '  n int := 0;');
      EXECUTE d;
    END IF;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.zoom_queue_enqueue(text,uuid,uuid,jsonb,text),
  public.zoom_queue_redirect(), public.zoom_queue_claim(integer),
  public.zoom_queue_mark(uuid,text,text),
  public.connector_retry_record(text,text,jsonb,text,integer,integer,text),
  public.connector_retry_claim(integer), public.connector_retry_done(uuid),
  public.intfw_connection_delete(text,text) FROM PUBLIC;
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY[
      'zoom_queue_enqueue(text,uuid,uuid,jsonb,text)',
      'zoom_queue_claim(integer)', 'zoom_queue_mark(uuid,text,text)',
      'connector_retry_record(text,text,jsonb,text,integer,integer,text)',
      'connector_retry_claim(integer)', 'connector_retry_done(uuid)',
      'intfw_connection_delete(text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.connector_outbox_record(text,text,jsonb,text,text,integer,integer,text),
  public.connector_report_json(), public.google_meet_watch_json(),
  public.google_meet_watch_save(text,text,bigint,text), public.google_meet_watch_delete(text),
  public.connector_connection_delete(text,text),
  public.connector_outbox_claim_teams(integer),
  public.connector_outbox_mark(uuid,boolean,integer,text),
  public.admin_outbound_deliveries_page(integer,text),
  public.admin_delete_outbound_destination(uuid,text),
  public.outbound_delivery_enqueue(uuid,text,uuid,jsonb,text,uuid),
  public.outbound_delivery_finish(uuid,boolean,text),
  public.outbound_delivery_redirect(),
  public.outbound_claim(integer), public.outbound_claim_channels(integer),
  public.outbound_mark(uuid,boolean,integer,text),
  public.outbound_mark_channel(uuid,boolean,boolean,text,integer,text),
  public.admin_outbound_requeue(uuid,text),
  public.admin_outbound_deliveries(integer),
  public.outbound_deadletter_auto(),
  public.outbound_defer_adaptive(uuid,integer,text),
  public.outbound_mark_suppressed(uuid),
  public.admin_dlq_replay(integer,text) FROM PUBLIC;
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
      'admin_delete_outbound_destination(uuid,text)',
      'outbound_delivery_enqueue(uuid,text,uuid,jsonb,text,uuid)',
      'outbound_delivery_finish(uuid,boolean,text)',
      'outbound_claim(integer)', 'outbound_claim_channels(integer)',
      'outbound_mark(uuid,boolean,integer,text)',
      'outbound_mark_channel(uuid,boolean,boolean,text,integer,text)',
      'admin_outbound_requeue(uuid,text)',
      'admin_outbound_deliveries(integer)',
      'outbound_deadletter_auto()',
      'outbound_defer_adaptive(uuid,integer,text)',
      'outbound_mark_suppressed(uuid)',
      'admin_dlq_replay(integer,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
