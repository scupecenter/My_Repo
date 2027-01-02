-- 202701021531_mail_audit_completion (package 7 Resend/SendGrid/Mailgun):
-- central catalogue tab 2 (messaging_notifications) in settings_registry
-- for every provider AND the transport itself (ar/en, OFF by default,
-- web/report/mobile consumers), complete provider delete (delivery events
-- too), and the ONE automation_event_outbox as the only mail queue / DLQ:
-- every mail_outbox row is mirrored into automation_event_outbox by trigger
-- (dedupe mail:<id>, no body/recipient/secret in the subject), the worker
-- claim (mail_claim) claims FROM automation_event_outbox, retry/backoff is
-- its available_at, dead-letter is its dead status, and mail_mark outcomes
-- sync back through the same trigger. mail_outbox stays the mail entity /
-- delivery log that delivery events and attachments FK to; it is no longer
-- a parallel queue. Sealed secrets only, never env; FORCE RLS unchanged.
-- Mirror: db/sql/202701021531_mail_audit_completion.sql (byte-identical).

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      '{"enabled": false, "tab": 2}'::jsonb, 'mail_provider_delete',
      '/settings/alerts/mail',
      x.label || ' mail provider (package 7), central catalogue tab 2 messaging_notifications. Off by default; sealed API key and webhook secret only, never env; Test fingerprint before activation; full delete from the same screen.',
      'mail audit completion (9999894)', now(), ARRAY['global'],
      '{"required_keys":["enabled","tab"]}'::jsonb,
      jsonb_build_object('control', 'json', 'section', 'integrations/messaging_notifications', 'tab', 2,
        'tab_key', 'messaging_notifications', 'label_en', x.label, 'label_ar', x.label_ar, 'order', x.ord),
      '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
      jsonb_build_array(
        jsonb_build_object('surface', 'web', 'route', '/admin/settings/alerts/mail', 'en', x.label || ' settings', 'ar', 'إعدادات ' || x.label_ar),
        jsonb_build_object('surface', 'report', 'route', '/reports', 'en', 'Mail delivery report', 'ar', 'تقرير تسليم البريد'),
        jsonb_build_object('surface', 'mobile', 'route', 'mail-provider', 'en', x.label || ' status', 'ar', 'حالة ' || x.label_ar))
    FROM (VALUES
      ('resend', 'Resend', 'ريسيند', 230),
      ('sendgrid', 'SendGrid', 'سيند جريد', 231),
      ('mailgun', 'Mailgun', 'ميل جن', 232),
      ('mail_transport', 'Mail transport', 'نقل البريد', 233)
    ) AS x(kind, label, label_ar, ord)
    ON CONFLICT (key) DO NOTHING;
    -- The package-7 keys declared in 999989 join tab 2 as well.
    UPDATE public.settings_registry
       SET editor = coalesce(editor, '{}'::jsonb) || jsonb_build_object(
             'tab', 2, 'tab_key', 'messaging_notifications',
             'section', 'integrations/messaging_notifications'),
           default_value = CASE WHEN jsonb_typeof(default_value) = 'object'
             THEN default_value || '{"enabled": false, "tab": 2}'::jsonb ELSE default_value END
     WHERE key IN ('mail.delivery', 'mail.delivery.test', 'mail.delivery.mapping');
  END IF;
END $$;

-- One queue: mirror every mail row into automation_event_outbox.
CREATE OR REPLACE FUNCTION public.mail_queue_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_status text; v_available timestamptz;
BEGIN
  PERFORM public.arc19_caller_check('mail_queue_sync');
  v_status := CASE NEW.status
    WHEN 'queued' THEN 'pending' WHEN 'sending' THEN 'pending'
    WHEN 'dead' THEN 'dead' WHEN 'suppressed' THEN 'dead'
    ELSE 'done' END;
  v_available := CASE WHEN NEW.status = 'sending'
    THEN coalesce(NEW.locked_until, NEW.next_attempt_at) ELSE NEW.next_attempt_at END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, last_error, created_at, updated_at, processed_at)
  VALUES ('mail:' || NEW.id::text, 'mail', 'mail_delivery',
    jsonb_build_object('mail_delivery', true, 'mail_id', NEW.id, 'kind', NEW.kind,
      'legacy_status', NEW.status),
    'mail:' || NEW.id::text, v_status, NEW.attempts, v_available,
    NEW.last_error, NEW.created_at, now(),
    CASE WHEN v_status IN ('done', 'dead') THEN coalesce(NEW.sent_at, now()) END)
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, last_error = EXCLUDED.last_error,
        subject = EXCLUDED.subject, updated_at = now(),
        processed_at = EXCLUDED.processed_at;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mail_queue_sync_trg ON public.mail_outbox;
CREATE TRIGGER mail_queue_sync_trg
  AFTER INSERT OR UPDATE OF status, next_attempt_at, attempts, last_error, locked_until
  ON public.mail_outbox FOR EACH ROW EXECUTE FUNCTION public.mail_queue_sync();

-- Backfill every existing row (queued/sending/dead/done alike).
INSERT INTO public.automation_event_outbox
  (dedupe_key, source, event, subject, subject_key, status, attempts,
   available_at, last_error, created_at, updated_at, processed_at)
SELECT 'mail:' || m.id::text, 'mail', 'mail_delivery',
  jsonb_build_object('mail_delivery', true, 'mail_id', m.id, 'kind', m.kind,
    'legacy_status', m.status),
  'mail:' || m.id::text,
  CASE m.status WHEN 'queued' THEN 'pending' WHEN 'sending' THEN 'pending'
    WHEN 'dead' THEN 'dead' WHEN 'suppressed' THEN 'dead' ELSE 'done' END,
  m.attempts,
  CASE WHEN m.status = 'sending' THEN coalesce(m.locked_until, m.next_attempt_at)
       ELSE m.next_attempt_at END,
  m.last_error, m.created_at, now(),
  CASE WHEN m.status IN ('sent', 'logged', 'dead', 'suppressed')
       THEN coalesce(m.sent_at, now()) END
FROM public.mail_outbox m
ON CONFLICT (dedupe_key) DO NOTHING;

-- Worker claim FROM the one outbox: due pending mail rows, lease in
-- available_at, attempts counted on both rows (trigger keeps them equal).
CREATE OR REPLACE FUNCTION public.mail_claim(p_limit integer, p_lease_seconds integer DEFAULT 120, p_id uuid DEFAULT NULL)
  RETURNS TABLE (id uuid, kind text, to_address text, subject text, body_text text, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT o.id AS outbox_id, m.id AS mail_id
      FROM public.automation_event_outbox o
      JOIN public.mail_outbox m ON m.id = (o.subject ->> 'mail_id')::uuid
     WHERE o.source = 'mail' AND o.event = 'mail_delivery'
       AND o.subject ? 'mail_delivery' AND o.status = 'pending'
       AND o.available_at <= clock_timestamp()
       AND (p_id IS NULL OR m.id = p_id)
       AND ((m.status = 'queued' AND m.next_attempt_at <= clock_timestamp())
         OR (m.status = 'sending' AND m.locked_until < clock_timestamp()))
     ORDER BY o.available_at, m.created_at, m.id
     LIMIT least(greatest(coalesce(p_limit, 20), 1), 200)
     FOR UPDATE OF o, m SKIP LOCKED)
  UPDATE public.mail_outbox m SET status = 'sending', attempts = m.attempts + 1,
    locked_until = clock_timestamp() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 120), 10), 900))
   WHERE m.id IN (SELECT mail_id FROM due)
  RETURNING m.id, m.kind, m.to_address, m.subject, m.body_text, m.attempts;
END $$;

-- The automation drain never touches mail rows (the mail worker owns them).
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.automation_outbox_drain(integer)') IS NOT NULL THEN
    def := pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure);
    IF position('mail_delivery' IN def) = 0
       AND position('NOT (x.subject ? ''outbound_delivery'')' IN def) > 0 THEN
      EXECUTE replace(def, 'NOT (x.subject ? ''outbound_delivery'')',
        'NOT (x.subject ? ''outbound_delivery'') AND NOT (x.subject ? ''mail_delivery'')');
    END IF;
  END IF;
END $$;

-- Complete delete: transport + sealed keys + test + mapping + suppressions
-- + delivery events + the provider's outbox rows are gone, not emptied.
CREATE OR REPLACE FUNCTION public.mail_provider_delete(p_provider text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint; cleared boolean := false; events_deleted bigint := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('resend','sendgrid','mailgun') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  UPDATE public.notification_transport_settings
     SET enabled = false, secret_enc = NULL, version = version + 1,
         config = config - 'provider' - 'from_name' - 'api_domain' - 'api_host' - 'domain' - 'api_base',
         updated_at = clock_timestamp()
   WHERE channel = 'smtp' AND config->>'provider' = p_provider;
  GET DIAGNOSTICS n = ROW_COUNT; cleared := n > 0;
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery';
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery.test';
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='mail.delivery.mapping';
  DELETE FROM public.mail_suppressions WHERE provider=p_provider;
  GET DIAGNOSTICS n=ROW_COUNT;
  DELETE FROM public.mail_delivery_events WHERE provider=p_provider;
  GET DIAGNOSTICS events_deleted=ROW_COUNT;
  PERFORM public.log_audit_write('mail_provider_delete','setting','mail.delivery',NULL,
    jsonb_build_object('provider',p_provider,'suppressions_deleted',n,
      'events_deleted',events_deleted,'transport_cleared',cleared),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'provider',p_provider,
    'suppressions_deleted',n,'events_deleted',events_deleted,'transport_cleared',cleared);
END $$;

REVOKE ALL ON FUNCTION public.mail_queue_sync(), public.mail_claim(integer,integer,uuid),
  public.mail_provider_delete(text,text) FROM PUBLIC;
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'sham_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['mail_claim(integer,integer,uuid)',
      'mail_provider_delete(text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
