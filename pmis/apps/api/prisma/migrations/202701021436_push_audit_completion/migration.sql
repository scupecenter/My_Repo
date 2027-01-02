-- 202701021436_push_audit_completion (packages 8 Web Push / 23 FCM-APNs /
-- 60 Expo-OneSignal): central catalogue tab 2 (messaging_notifications) in
-- settings_registry for every provider (ar/en, OFF by default, web/report/
-- mobile consumers), complete FCM/APNs delete (sealed key, recorded test,
-- config keys, outbox outcome and queue rows), Report Center source, and the
-- ONE automation_event_outbox as the only push queue / DLQ / outcome log:
-- push_queue_sync mirrors every subscription's due state into the outbox
-- (dedupe push:<subscription>, no endpoint/token in the subject), push_due
-- and push_device_due claim through the outbox, retry is its available_at,
-- dead-letter is its dead status, and every delivery outcome is recorded
-- on that same outbox; no parallel delivery-log table exists. Sealed secrets only,
-- never env; FORCE RLS unchanged.
-- Mirror: db/sql/202701021436_push_audit_completion.sql (byte-identical).

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      '{"enabled": false, "tab": 2}'::jsonb, x.door, '/settings/alerts/web-push',
      x.label || ' push provider (package ' || x.pkg || '), central catalogue tab 2 messaging_notifications. Off by default; sealed secret only, never env; Test fingerprint before activation; full delete from the same screen.',
      'push audit completion (9999895)', now(), ARRAY['global'],
      '{"required_keys":["enabled","tab"]}'::jsonb,
      jsonb_build_object('control', 'json', 'section', 'integrations/messaging_notifications', 'tab', 2,
        'tab_key', 'messaging_notifications', 'label_en', x.label, 'label_ar', x.label_ar, 'order', x.ord),
      '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
      jsonb_build_array(
        jsonb_build_object('surface', 'web', 'route', '/admin/settings/alerts/web-push', 'en', x.label || ' settings', 'ar', 'إعدادات ' || x.label_ar),
        jsonb_build_object('surface', 'report', 'route', '/reports', 'en', 'Push delivery report', 'ar', 'تقرير تسليم الإشعارات'),
        jsonb_build_object('surface', 'mobile', 'route', '/admin/push-providers/catalogue', 'en', x.label || ' status', 'ar', 'حالة ' || x.label_ar))
    FROM (VALUES
      ('push', 'Web Push (VAPID)', 'إشعارات الويب', 8, 240, 'push_vapid_delete'),
      ('fcm', 'Firebase Cloud Messaging', 'إشعارات فايربيس', 23, 241, 'mobile_push_delete'),
      ('apns', 'Apple Push (APNs)', 'إشعارات آبل', 23, 242, 'mobile_push_delete'),
      ('expo', 'Expo notifications', 'إشعارات إكسبو', 60, 243, 'push_provider_delete'),
      ('onesignal', 'OneSignal', 'ون سيجنال', 60, 244, 'push_provider_delete')
    ) AS x(kind, label, label_ar, pkg, ord, door)
    ON CONFLICT (key) DO NOTHING;
    UPDATE public.settings_registry
       SET editor = coalesce(editor, '{}'::jsonb) || jsonb_build_object(
             'tab', 2, 'tab_key', 'messaging_notifications',
             'section', 'integrations/messaging_notifications'),
           consumers = coalesce(consumers, '[]'::jsonb) || jsonb_build_array(
             jsonb_build_object('surface', 'report', 'route', '/reports', 'en', 'Push delivery report', 'ar', 'تقرير تسليم الإشعارات'),
             jsonb_build_object('surface', 'mobile', 'route', '/admin/push-providers/catalogue', 'en', 'Push status', 'ar', 'حالة الإشعارات'))
     WHERE key IN ('push.providers', 'push.providers.test', 'push.vapid.test', 'push.mobile.test');
  END IF;
END $$;

-- One queue: mirror subscription due state into automation_event_outbox.
CREATE OR REPLACE FUNCTION public.push_queue_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.arc19_caller_check('push_queue_sync');
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.automation_event_outbox WHERE dedupe_key = 'push:' || OLD.id::text;
    RETURN OLD;
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, created_at, updated_at, processed_at)
  VALUES ('push:' || NEW.id::text, 'push', 'push_delivery',
    jsonb_build_object('push_delivery', true, 'subscription_id', NEW.id,
      'provider', NEW.provider, 'user_id', NEW.user_id),
    'push:' || NEW.id::text,
    CASE WHEN NEW.dead_letter_at IS NOT NULL THEN 'dead' ELSE 'pending' END,
    coalesce(NEW.failed_count, 0), coalesce(NEW.next_attempt_at, now()),
    now(), now(), NEW.dead_letter_at)
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, subject = EXCLUDED.subject,
        updated_at = now(), processed_at = EXCLUDED.processed_at;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS push_queue_sync_trg ON public.push_subscriptions;
CREATE TRIGGER push_queue_sync_trg
  AFTER INSERT OR UPDATE OF provider, user_id, next_attempt_at, dead_letter_at, failed_count
     OR DELETE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.push_queue_sync();
INSERT INTO public.automation_event_outbox
  (dedupe_key, source, event, subject, subject_key, status, attempts, available_at, created_at, updated_at, processed_at)
SELECT 'push:' || s.id::text, 'push', 'push_delivery',
  jsonb_build_object('push_delivery', true, 'subscription_id', s.id, 'provider', s.provider, 'user_id', s.user_id),
  'push:' || s.id::text,
  CASE WHEN s.dead_letter_at IS NOT NULL THEN 'dead' ELSE 'pending' END,
  coalesce(s.failed_count, 0), coalesce(s.next_attempt_at, now()), now(), now(), s.dead_letter_at
FROM public.push_subscriptions s
ON CONFLICT (dedupe_key) DO NOTHING;

-- Every outcome lands on the one outbox only; no parallel log table.
CREATE OR REPLACE FUNCTION public.push_record_outcome(p_sub uuid, p_provider text, p_outcome text, p_reason text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  PERFORM public.arc19_caller_check('push_record_outcome');
  -- The ONE automation_event_outbox is the only outcome record: no parallel
  -- delivery-log table or queue exists beside it.
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts,
     available_at, created_at, updated_at, processed_at)
  VALUES ('push-outcome:' || v_id::text, 'push', 'push_delivery_outcome',
    jsonb_build_object('push_delivery', true, 'subscription_id', p_sub,
      'provider', p_provider, 'outcome', p_outcome,
      'reason', left(coalesce(nullif(p_reason,''), p_outcome), 80)),
    'push-outcome:' || v_id::text,
    CASE WHEN p_outcome IN ('dead', 'gone') THEN 'dead' ELSE 'done' END,
    0, now(), now(), now(), now())
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

-- Due doors claim through the one outbox.
CREATE OR REPLACE FUNCTION public.push_due(p_limit integer)
RETURNS TABLE(sub_id uuid,endpoint text,p256dh text,auth text,newest timestamptz,n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_due: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN QUERY SELECT s.id,s.endpoint,s.p256dh,s.auth,max(n.created_at),count(*)::int
  FROM public.automation_event_outbox o
  JOIN public.push_subscriptions s ON s.id=(o.subject->>'subscription_id')::uuid
  JOIN public.users u ON u.id=s.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL
  JOIN public.notifications n ON n.user_id=s.user_id AND n.channel='in_app' AND n.read_at IS NULL
    AND n.created_at>s.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until<=now())
  WHERE o.source='push' AND o.event='push_delivery' AND o.subject ? 'push_delivery'
    AND o.status='pending' AND o.available_at<=now()
    AND s.provider='web' AND s.dead_letter_at IS NULL
    AND (s.next_attempt_at IS NULL OR s.next_attempt_at<=now())
  GROUP BY s.id,s.endpoint,s.p256dh,s.auth ORDER BY min(n.created_at)
  LIMIT greatest(1,least(p_limit,200));
END $$;
CREATE OR REPLACE FUNCTION public.push_device_due(p_limit integer)
RETURNS TABLE(sub_id uuid,provider text,device_token text,newest timestamptz,n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push' THEN
    RAISE EXCEPTION 'push_device_due: signed web_push job required' USING ERRCODE='insufficient_privilege'; END IF;
  RETURN QUERY SELECT s.id,s.provider,s.device_token,max(n.created_at),count(*)::int
  FROM public.automation_event_outbox o
  JOIN public.push_subscriptions s ON s.id=(o.subject->>'subscription_id')::uuid
  JOIN public.users u ON u.id=s.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL
  JOIN public.notifications n ON n.user_id=s.user_id AND n.channel='in_app' AND n.read_at IS NULL
    AND n.created_at>s.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until<=now())
  WHERE o.source='push' AND o.event='push_delivery' AND o.subject ? 'push_delivery'
    AND o.status='pending' AND o.available_at<=now()
    AND s.provider IN ('expo','onesignal') AND s.device_token IS NOT NULL
    AND s.dead_letter_at IS NULL AND (s.next_attempt_at IS NULL OR s.next_attempt_at<=now())
  GROUP BY s.id,s.provider,s.device_token ORDER BY min(n.created_at)
  LIMIT greatest(1,least(p_limit,200));
END $$;

-- Complete FCM/APNs delete (package 23).
CREATE OR REPLACE FUNCTION public.mobile_push_delete(p_provider text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint; log_deleted bigint := 0; outbox_deleted bigint := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_provider NOT IN ('fcm','apns') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  DELETE FROM public.connect_mobile_push_secrets WHERE provider=p_provider;
  GET DIAGNOSTICS n=ROW_COUNT;
  UPDATE public.settings SET value=value-p_provider,updated_by=public.app_actor(),updated_at=clock_timestamp()
   WHERE key='push.mobile.test';
  UPDATE public.settings
     SET value = (value - ('push_'||p_provider||'_enabled')
                        - ('push_'||p_provider||'_team_id')
                        - ('push_'||p_provider||'_key_id')
                        - ('push_'||p_provider||'_sandbox')
                        - ('push_'||p_provider||'_project_id'))
                 || jsonb_build_object('push_'||p_provider||'_enabled', false),
         updated_by=public.app_actor(), updated_at=clock_timestamp()
   WHERE key='mobile.features';
  SELECT count(*) INTO log_deleted FROM public.automation_event_outbox
   WHERE source='push' AND event='push_delivery_outcome' AND subject->>'provider'=p_provider;
  DELETE FROM public.automation_event_outbox
   WHERE source='push' AND subject->>'provider'=p_provider;
  GET DIAGNOSTICS outbox_deleted=ROW_COUNT;
  PERFORM public.log_audit_write('mobile_push_delete','setting','push.mobile',NULL,
    jsonb_build_object('provider',p_provider,'secrets_deleted',n,
      'log_deleted',log_deleted,'outbox_deleted',outbox_deleted),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'provider',p_provider,
    'secrets_deleted',n,'log_deleted',log_deleted,'outbox_deleted',outbox_deleted);
END $$;

-- Report Center source: counts per provider from the one outbox.
CREATE OR REPLACE FUNCTION public.push_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('tab', 2, 'tab_key', 'messaging_notifications',
    'states', (SELECT coalesce(jsonb_object_agg(provider, jsonb_build_object(
        'enabled', false, 'deadLetters', dead_n, 'delivered', ok_n)), '{}'::jsonb)
      FROM (SELECT subject->>'provider' AS provider,
              count(*) FILTER (WHERE subject->>'outcome'='dead') AS dead_n,
              count(*) FILTER (WHERE subject->>'outcome'='ok') AS ok_n
            FROM public.automation_event_outbox
            WHERE source='push' AND event='push_delivery_outcome'
            GROUP BY subject->>'provider') s),
    'outbox', (SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE status='pending'),
        'dead', count(*) FILTER (WHERE status='dead'),
        'done', count(*) FILTER (WHERE status='done'))
      FROM public.automation_event_outbox WHERE source='push'));
END $$;

REVOKE ALL ON FUNCTION public.push_queue_sync(), public.mobile_push_delete(text,text),
  public.push_report_json(), public.push_due(integer), public.push_device_due(integer),
  public.push_record_outcome(uuid,text,text,text) FROM PUBLIC;
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'sham_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['mobile_push_delete(text,text)','push_report_json()',
      'push_due(integer)','push_device_due(integer)',
      'push_record_outcome(uuid,text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
