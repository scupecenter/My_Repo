-- 202701021501_mail_rls_watch (packages 17+49): FORCE RLS on every mail table, Gmail watch/history
-- state, report door, settings_registry provider rows OFF ar/en (mail tab). Outcomes emit
-- through automation_event_outbox only (automation_emit_event, dedupe-keyed).
-- Mirror: apps/api/prisma/migrations/202701021501_mail_rls_watch/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mail_accounts','mail_messages','mail_delivery_log','mail_sync_log','notification_transport_settings'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    END IF;
  END LOOP;
END $$;

-- Gmail watch/history cursor per account (historyId + watch expiry), no secret here.
ALTER TABLE public.mail_accounts
  ADD COLUMN IF NOT EXISTS gmail_history_id text,
  ADD COLUMN IF NOT EXISTS gmail_watch_expires_at timestamptz;

INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('mail.provider.graph', 'mail', 'object', '{"enabled":false}'::jsonb, 'mail_account_off', '/settings/mail', 'Microsoft Graph mailbox provider (OFF until tested and activated).', 'mail rls/watch 12763', now()),
  ('mail.provider.ews', 'mail', 'object', '{"enabled":false}'::jsonb, 'mail_account_off', '/settings/mail', 'Exchange EWS mailbox provider (OFF until tested and activated).', 'mail rls/watch 12763', now()),
  ('mail.provider.imap', 'mail', 'object', '{"enabled":false}'::jsonb, 'mail_account_off', '/settings/mail', 'IMAP mailbox provider (OFF until tested and activated).', 'mail rls/watch 12763', now()),
  ('mail.provider.gmail', 'mail', 'object', '{"enabled":false}'::jsonb, 'mail_account_off', '/settings/mail', 'Gmail API provider with watch/history sync (OFF until tested and activated).', 'mail rls/watch 12763', now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'editor') THEN
    UPDATE public.settings_registry SET editor = jsonb_build_object(
      'control', 'json', 'section', 'mail/providers', 'tab', 'mail',
      'label_en', CASE key WHEN 'mail.provider.graph' THEN 'Microsoft Graph'
                           WHEN 'mail.provider.ews' THEN 'Exchange EWS'
                           WHEN 'mail.provider.imap' THEN 'IMAP'
                           ELSE 'Gmail API' END,
      'label_ar', CASE key WHEN 'mail.provider.graph' THEN 'مايكروسوفت جراف'
                           WHEN 'mail.provider.ews' THEN 'إكستشينج EWS'
                           WHEN 'mail.provider.imap' THEN 'IMAP'
                           ELSE 'جيميل' END)
    WHERE key LIKE 'mail.provider.%';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mail_provider_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'mail report: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('provider', provider, 'accounts', count(*)) ORDER BY provider)
    FROM public.mail_accounts GROUP BY provider), '[]'::jsonb),
    'dlq', (SELECT count(*) FROM public.mail_delivery_log WHERE status = 'dead'));
END $$;

CREATE OR REPLACE FUNCTION public.mail_watch_emit(p_account_id uuid, p_history_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL
     AND coalesce(current_setting('app.job_name', true), '') <> 'gmail-push' THEN
    RAISE EXCEPTION 'mail watch: no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.mail_accounts SET gmail_history_id = p_history_id,
    gmail_watch_expires_at = clock_timestamp() + interval '7 days'
   WHERE id = p_account_id
     AND (public.app_actor() IS NOT NULL OR provider = 'gmail');
  IF NOT FOUND THEN RAISE EXCEPTION 'mail watch: no such gmail mailbox' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.automation_emit_event('mail', 'mail.gmail.watch',
    jsonb_build_object('account_id', p_account_id, 'history_id', p_history_id),
    'mail:gmail:watch:' || p_account_id::text || ':' || p_history_id);
  RETURN jsonb_build_object('emitted', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_provider_report_json()', 'mail_watch_emit(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
