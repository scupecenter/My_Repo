-- 99935_mail_audit_completion (packages 17/49, FINAL-AUDIT-60):
--   * central catalogue tab 2 (messaging_notifications) in
--     settings_registry for smtp-email, mail-graph-ews-imap and gmail
--     (Arabic/English, OFF by default, web/report/mobile consumers);
--   * the ONE automation_event_outbox is the delivery/sync log: every
--     mail_sync_log row mirrors into it by trigger (dedupe
--     mail-sync:<id>, no subject, body, address or secret in the
--     subject); a failed sync lands dead (the DLQ an admin reads);
--   * FORCE RLS re-asserted on every mail table (2200) so the package
--     gate is proven in this carrier, not only in an older migration.
-- Sealed secrets only, zero env. Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/99935_mail_audit_completion/migration.sql
-- (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      '{"enabled": false, "tab": 2}'::jsonb, 'mail_account_delete',
      '/settings/mail',
      x.label || ' (package ' || x.pkg || '), central catalogue tab 2 messaging_notifications. Off by default; sealed secret only, never env; pinned provider hosts; Test fingerprint before activation; custom field mapping and conflict policy; full delete from the same screen.',
      'mail audit completion (99935)', now()
    FROM (VALUES
      ('smtp', 'Email sending (SMTP / API)', 17),
      ('mail_graph_ews_imap', 'Microsoft Graph / EWS / IMAP mail', 17),
      ('gmail', 'Gmail API', 49)
    ) AS x(kind, label, pkg)
    ON CONFLICT (key) DO NOTHING;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'editor') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET editor = coalesce(editor, '{}'::jsonb) || jsonb_build_object(
                 'tab', 2, 'tab_key', 'messaging_notifications',
                 'section', 'integrations/messaging_notifications',
                 'label_ar', CASE key
                   WHEN 'integrations.smtp' THEN 'إرسال البريد'
                   WHEN 'integrations.gmail' THEN 'جيميل'
                   ELSE 'بريد مايكروسوفت وIMAP' END)
         WHERE key IN ('integrations.smtp', 'integrations.mail_graph_ews_imap',
                       'integrations.gmail')$q$;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'consumers') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET consumers = jsonb_build_array(
                 jsonb_build_object('surface', 'web', 'route', '/settings/mail'),
                 jsonb_build_object('surface', 'report', 'route', '/reports'),
                 jsonb_build_object('surface', 'mobile', 'route', 'mailbox'))
         WHERE key IN ('integrations.smtp', 'integrations.mail_graph_ews_imap',
                       'integrations.gmail')
           AND (consumers IS NULL OR consumers = '[]'::jsonb)$q$;
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mail_sync_outbox_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_status text;
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NULL THEN RETURN NEW; END IF;
  v_status := CASE WHEN NEW.status = 'ok' THEN 'done' ELSE 'dead' END;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, attempts, available_at,
     last_error, processed_at, updated_at)
  VALUES ('mail-sync:' || NEW.id::text, 'mail', 'mail_' || NEW.kind,
    jsonb_build_object('account_id', NEW.account_id, 'kind', NEW.kind,
      'legacy_status', NEW.status),
    v_status, 1, now(),
    CASE WHEN NEW.status = 'error' THEN left(NEW.detail, 500) END,
    now(), now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, last_error = EXCLUDED.last_error,
        processed_at = EXCLUDED.processed_at, updated_at = now();
  RETURN NEW;
END;
$$;
DO $$ BEGIN
  IF to_regclass('public.mail_sync_log') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS mail_sync_log_outbox_track ON public.mail_sync_log;
    CREATE TRIGGER mail_sync_log_outbox_track
      AFTER INSERT OR UPDATE ON public.mail_sync_log
      FOR EACH ROW EXECUTE FUNCTION public.mail_sync_outbox_track();
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_accounts', 'mail_account_secrets',
      'mail_messages', 'mail_message_attachments', 'mail_sync_log',
      'mail_shared_inboxes', 'mail_shared_members', 'mail_shared_items'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;
