-- 99935_mail_audit_completion (package 17, FINAL-AUDIT-60):
--   * central catalogue tab 2 (messaging_notifications) in
--     settings_registry for the one implemented mail provider family
--     (mail-graph-ews-imap: graph/ews/imap; Arabic/English, OFF by
--     default, web consumer). No catalogue entry without a provider
--     implementation and a caller behind it;
--   * the connection test fingerprint, the custom field mapping and the
--     conflict policy live in the account config: mail_account_save
--     learns the three keys (MailboxService.connect tests the provider
--     and stores the fingerprint before saving; sync applies the
--     mapping and the conflict decision, reading the stored copy
--     through mail_message_state);
--   * mail_account_delete is the full delete: the account row goes and
--     the sealed secret, synced messages, attachments and sync log go
--     with it by cascade (DELETE /mailbox/account);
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
      x.label || ' (package ' || x.pkg || '), central catalogue tab 2 messaging_notifications. Off by default; sealed secret only, never env; pinned provider hosts; Test fingerprint before activation; custom field mapping and conflict policy; full delete of the account with its sealed secret and synced messages.',
      'mail audit completion (99935)', now()
    FROM (VALUES
      ('mail_graph_ews_imap', 'Microsoft Graph / EWS / IMAP mail', 17)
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
                 'label_ar', 'بريد مايكروسوفت وIMAP')
         WHERE key = 'integrations.mail_graph_ews_imap'$q$;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'consumers') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET consumers = jsonb_build_array(
                 jsonb_build_object('surface', 'web', 'route', '/settings/mail'))
         WHERE key = 'integrations.mail_graph_ews_imap'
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

-- The full delete behind DELETE /mailbox/account: the caller's account row
-- is deleted, and mail_account_secrets, mail_messages (with attachments)
-- and mail_sync_log follow by their ON DELETE CASCADE foreign keys (2200).
-- Like the old disconnect it stays open while the module is off, so an
-- employee can always remove their mailbox and its sealed secret.
CREATE OR REPLACE FUNCTION public.mail_account_delete() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'mail account: a signed-in user only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.mail_accounts WHERE user_id = public.app_actor()
  RETURNING id INTO v_id;
  PERFORM public.log_audit_write('mail_account_delete', 'mail_account',
    public.app_actor()::text, NULL,
    jsonb_build_object('deleted', v_id IS NOT NULL, 'account_id', v_id),
    'mailbox fully deleted');
  RETURN jsonb_build_object('deleted', v_id IS NOT NULL, 'account_id', v_id);
END $$;

-- The stored copy of one provider message for the sync conflict decision:
-- received_at and is_read of the caller's own row, or NULL when the
-- provider message was never stored.
CREATE OR REPLACE FUNCTION public.mail_message_state(p_provider_msg_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN
    RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('received_at', m.received_at, 'is_read', m.is_read)
    FROM public.mail_messages m
    WHERE m.user_id = public.app_actor() AND m.provider_msg_id = left(coalesce(p_provider_msg_id, ''), 500)
    LIMIT 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_account_delete()', 'mail_message_state(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- mail_account_save learns the three config keys the tested connection
-- stores: field_mapping, conflict_policy, connection_fingerprint. Patched
-- in place on the live definition (the 2200 door stays the one door);
-- a missing anchor raises instead of silently leaving connect broken.
DO $$
DECLARE def text; anchor text := '''smtp_username'') THEN'; hits int;
BEGIN
  IF to_regprocedure('public.mail_account_save(text,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'mail_account_save door is missing (2200 must land first)';
  END IF;
  def := pg_get_functiondef('public.mail_account_save(text,text,text,jsonb)'::regprocedure);
  IF position('''field_mapping''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'mail_account_save: expected one config whitelist anchor, found %', hits; END IF;
    def := replace(def, anchor,
      '''smtp_username'', ''field_mapping'', ''conflict_policy'', ''connection_fingerprint'') THEN');
    EXECUTE def;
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
