-- 202701021419_channel_m365_audit_completion (packages 15/16, FINAL-AUDIT-60):
--   * central catalogue in settings_registry: SharePoint/OneDrive tab 6
--     (storage_files), WhatsApp/Telegram/SMS tab 2
--     (messaging_notifications), Arabic/English, OFF by default,
--     web/report/mobile consumers;
--   * the ONE automation_event_outbox is the only queue: outbound
--     deliveries and the m365 decision queue mirror into it by trigger
--     (dedupe outbound:<id> / m365-decision:<id>, no recipient, body,
--     sender, template or secret in the subject); the source tables stay
--     the delivery/decision log the admin reads;
--   * complete delete: a channel delete now DELETES its destinations and
--     its queued/held deliveries and its outbox rows (historical sent/dead
--     log and audit stay), the built-in row returns to the OFF empty seed
--     with no config, secret or test; an m365 delete removes the decision
--     queue in every status, links, sync, OAuth, tests, the ext settings
--     row itself and its outbox rows;
--   * FORCE RLS on the channel and m365 tables. Sealed secrets, zero env.
-- Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202701021419_channel_m365_audit_completion/migration.sql
-- (byte-identical).

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      jsonb_build_object('enabled', false, 'tab', x.tab),
      x.door, x.screen,
      x.label || ' (package ' || x.pkg || '), central catalogue tab ' || x.tab || ' ' || x.tab_key
        || '. Off by default; sealed secret only, never env; pinned provider hosts; '
        || 'Test fingerprint before activation; custom field mapping and conflict policy; '
        || 'full delete from the same screen.',
      'channel/m365 audit completion (9999904)', now()
    FROM (VALUES
      ('sharepoint', 'SharePoint / OneDrive', 15, 6, 'storage_files', 'm365_connection_delete', '/settings/integrations/sharepoint'),
      ('onedrive', 'OneDrive', 15, 6, 'storage_files', 'm365_connection_delete', '/settings/integrations/onedrive'),
      ('whatsapp', 'WhatsApp', 16, 2, 'messaging_notifications', 'admin_delete_outbound_channel', '/settings/alerts/outbound'),
      ('telegram', 'Telegram', 16, 2, 'messaging_notifications', 'admin_delete_outbound_channel', '/settings/alerts/outbound'),
      ('sms', 'SMS', 16, 2, 'messaging_notifications', 'admin_delete_outbound_channel', '/settings/alerts/outbound')
    ) AS x(kind, label, pkg, tab, tab_key, door, screen)
    ON CONFLICT (key) DO NOTHING;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'editor') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET editor = coalesce(editor, '{}'::jsonb) || jsonb_build_object(
                 'tab', CASE WHEN key IN ('integrations.sharepoint', 'integrations.onedrive') THEN 6 ELSE 2 END,
                 'tab_key', CASE WHEN key IN ('integrations.sharepoint', 'integrations.onedrive')
                                 THEN 'storage_files' ELSE 'messaging_notifications' END,
                 'label_ar', CASE key
                   WHEN 'integrations.sharepoint' THEN 'شيربوينت وون درايف'
                   WHEN 'integrations.onedrive' THEN 'ون درايف'
                   WHEN 'integrations.whatsapp' THEN 'واتساب'
                   WHEN 'integrations.telegram' THEN 'تيليجرام'
                   ELSE 'الرسائل النصية' END)
         WHERE key IN ('integrations.sharepoint', 'integrations.onedrive',
                       'integrations.whatsapp', 'integrations.telegram', 'integrations.sms')$q$;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'consumers') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET consumers = jsonb_build_array(
                 jsonb_build_object('surface', 'web', 'route', '/settings'),
                 jsonb_build_object('surface', 'report', 'route', '/reports'),
                 jsonb_build_object('surface', 'mobile', 'route', 'connector-surfaces'))
         WHERE key IN ('integrations.sharepoint', 'integrations.onedrive',
                       'integrations.whatsapp', 'integrations.telegram', 'integrations.sms')
           AND (consumers IS NULL OR consumers = '[]'::jsonb)$q$;
    END IF;
  END IF;
END $$;

-- One queue: outbound deliveries mirror into automation_event_outbox.
CREATE OR REPLACE FUNCTION public.outbound_delivery_outbox_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE j jsonb := to_jsonb(NEW); v_status text;
BEGIN
  PERFORM public.arc19_caller_check('outbound_delivery_outbox_track');
  IF to_regclass('public.automation_event_outbox') IS NULL THEN RETURN NEW; END IF;
  v_status := CASE j ->> 'status'
    WHEN 'sent' THEN 'done' WHEN 'delivered' THEN 'done' WHEN 'read' THEN 'done'
    WHEN 'dead' THEN 'dead' WHEN 'failed' THEN 'dead' WHEN 'blocked' THEN 'dead'
    ELSE 'pending' END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, attempts, available_at,
     last_error, processed_at, updated_at)
  VALUES ('outbound:' || (j ->> 'id'), 'outbound', 'channel_delivery',
    jsonb_build_object('channel', j ->> 'channel', 'delivery_id', j ->> 'id',
      'legacy_status', j ->> 'status'),
    v_status, coalesce((j ->> 'attempts')::int, 0),
    coalesce((j ->> 'next_attempt_at')::timestamptz, now()),
    left(j ->> 'last_error', 500),
    CASE WHEN v_status IN ('done', 'dead') THEN now() END, now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, last_error = EXCLUDED.last_error,
        subject = EXCLUDED.subject, processed_at = EXCLUDED.processed_at,
        updated_at = now();
  RETURN NEW;
END;
$$;
DO $$ BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS outbound_deliveries_outbox_track ON public.outbound_deliveries;
    CREATE TRIGGER outbound_deliveries_outbox_track
      AFTER INSERT OR UPDATE ON public.outbound_deliveries
      FOR EACH ROW EXECUTE FUNCTION public.outbound_delivery_outbox_track();
  END IF;
END $$;

-- One queue: m365 decisions mirror into the same outbox.
CREATE OR REPLACE FUNCTION public.m365_decision_outbox_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_status text;
BEGIN
  PERFORM public.arc19_caller_check('m365_decision_outbox_track');
  IF to_regclass('public.automation_event_outbox') IS NULL THEN RETURN NEW; END IF;
  v_status := CASE NEW.status WHEN 'done' THEN 'done'
    WHEN 'failed' THEN 'dead' ELSE 'pending' END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, attempts, available_at,
     last_error, processed_at, updated_at)
  VALUES ('m365-decision:' || NEW.id::text, 'm365', 'm365_decision',
    jsonb_build_object('kind', NEW.kind, 'decision_id', NEW.decision_id,
      'queue_id', NEW.id, 'legacy_status', NEW.status),
    v_status, NEW.attempts, now(), left(NEW.note, 500),
    CASE WHEN v_status IN ('done', 'dead') THEN coalesce(NEW.processed_at, now()) END,
    now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        last_error = EXCLUDED.last_error, subject = EXCLUDED.subject,
        processed_at = EXCLUDED.processed_at, updated_at = now();
  RETURN NEW;
END;
$$;
DO $$ BEGIN
  IF to_regclass('public.m365_decision_queue') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS m365_decision_outbox_track ON public.m365_decision_queue;
    CREATE TRIGGER m365_decision_outbox_track
      AFTER INSERT OR UPDATE ON public.m365_decision_queue
      FOR EACH ROW EXECUTE FUNCTION public.m365_decision_outbox_track();
  END IF;
END $$;

-- Complete channel delete (replaces 12742): destinations and unsent
-- deliveries are deleted, not archived/cancelled; outbox rows go too.
CREATE OR REPLACE FUNCTION public.admin_delete_outbound_channel(p_key text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur record; cancelled integer := 0; dests integer := 0; outbox_n integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.outbound_channels WHERE channel = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_key = 'mock' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/key', 'invalid', 'The mock test channel cannot be deleted.'))));
  END IF;
  DELETE FROM public.outbound_deliveries
   WHERE channel = p_key AND status IN ('queued', 'held');
  GET DIAGNOSTICS cancelled = ROW_COUNT;
  DELETE FROM public.outbound_destinations WHERE kind = p_key;
  GET DIAGNOSTICS dests = ROW_COUNT;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox
     WHERE source = 'outbound' AND subject ->> 'channel' = p_key
       AND status = 'pending';
    GET DIAGNOSTICS outbox_n = ROW_COUNT;
  END IF;
  IF p_key LIKE 'custom\_%' THEN
    DELETE FROM public.outbound_channels WHERE channel = p_key;
  ELSE
    UPDATE public.outbound_channels
       SET enabled = false, provider = 'default', definition = '{}'::jsonb, sender = '',
           secret_enc = NULL, templates = '{}'::jsonb, max_attempts = 3,
           backoff_minutes = '{1,5,30}'::integer[], version = version + 1,
           updated_at = clock_timestamp(), updated_by = public.app_actor()
     WHERE channel = p_key;
    BEGIN
      UPDATE public.outbound_channels
         SET last_test_status = NULL, last_test_at = NULL,
             last_test_detail = NULL, test_fingerprint = NULL
       WHERE channel = p_key;
    EXCEPTION WHEN undefined_column THEN NULL;
    END;
  END IF;
  PERFORM public.log_audit_write('outbound_channel_delete', 'outbound_channel', p_key,
    jsonb_build_object('enabled', cur.enabled, 'has_key', cur.secret_enc IS NOT NULL),
    jsonb_build_object('deleted', true, 'unsent_deliveries_deleted', cancelled,
      'destinations_deleted', dests, 'outbox_rows_deleted', outbox_n),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'channel', p_key,
    'cancelled_queued', cancelled, 'archived_destinations', dests,
    'destinations_deleted', dests, 'outbox_rows_deleted', outbox_n,
    'channels', (public.outbound_channels_json() -> 'channels'));
END $$;

-- Complete m365 delete (replaces 12744): every status, the ext row, outbox.
CREATE OR REPLACE FUNCTION public.m365_connection_delete(p_kind text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE links integer := 0; synced integer := 0; queued integer := 0; outbox_n integer := 0;
BEGIN
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind NOT IN ('sharepoint', 'onedrive') THEN
    PERFORM public.wf_err('not_found');
  END IF;
  DELETE FROM public.m365_decision_queue WHERE kind = p_kind;
  GET DIAGNOSTICS queued = ROW_COUNT;
  DELETE FROM public.m365_file_links WHERE kind = p_kind;
  GET DIAGNOSTICS links = ROW_COUNT;
  DELETE FROM public.m365_sync_state WHERE kind = p_kind;
  GET DIAGNOSTICS synced = ROW_COUNT;
  DELETE FROM public.m365_oauth_states WHERE kind = p_kind;
  DELETE FROM public.m365_connection_tests WHERE kind = p_kind;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox
     WHERE source = 'm365' AND subject ->> 'kind' = p_kind AND status = 'pending';
    GET DIAGNOSTICS outbox_n = ROW_COUNT;
  END IF;
  IF to_regclass('public.ext_integration_settings') IS NOT NULL THEN
    DELETE FROM public.ext_integration_settings WHERE kind = p_kind;
  END IF;
  PERFORM public.log_audit_write('m365_connection_delete', 'ext_integration', p_kind,
    jsonb_build_object('kind', p_kind),
    jsonb_build_object('deleted', true, 'links', links, 'sync_state', synced,
      'decisions_deleted', queued, 'outbox_rows_deleted', outbox_n),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'kind', p_kind, 'links', links,
    'sync_state', synced, 'pending_decisions', queued,
    'decisions_deleted', queued, 'outbox_rows_deleted', outbox_n);
END $$;

-- FORCE RLS on channel + m365 tables (definer doors + seeding only).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_channels', 'outbound_deliveries',
      'outbound_destinations', 'm365_file_links', 'm365_file_events',
      'm365_connection_tests', 'm365_decision_queue', 'm365_oauth_states',
      'm365_sync_state'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                         AND tablename = t AND policyname IN ('rls_definer', t || '_definer')) THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)',
                     t || '_definer', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = t AND policyname = 'rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL TO %s TO sham_app, pmis_app
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t,
        (SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord)
           FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                             'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                             'sham_identity_owner', 'sham_identity_owner'])
                WITH ORDINALITY AS want(rolname, ord)
          WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname)));
    END IF;
  END LOOP;
END $$;
