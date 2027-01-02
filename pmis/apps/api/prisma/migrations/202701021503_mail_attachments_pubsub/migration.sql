-- 202701021503_mail_attachments_pubsub (packages 17+49, carrier #3023): real
-- attachment bytes (IMAP BODY.PEEK sections / Gmail attachment download)
-- stored per message, and the Gmail Pub/Sub push receiver doors: a verified
-- push runs the real history sync (push wrapper doors below), it never only
-- records. Receiver audience/service account are set from Settings -> Mail
-- (mail_pubsub_settings_save, System Admin, audited; empty = receiver OFF).
-- Events ride
-- the one automation_event_outbox only. FORCE RLS, definer doors only.
-- Mirror: db/sql/202701021503_mail_attachments_pubsub.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.mail_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.mail_accounts (id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.mail_messages (id) ON DELETE CASCADE,
  provider_msg_id text NOT NULL,
  filename text NOT NULL,
  content_type text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, provider_msg_id, sha256, filename)
);
CREATE INDEX IF NOT EXISTS mail_attachments_message ON public.mail_attachments (message_id, created_at);
ALTER TABLE public.mail_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_attachments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.mail_attachments FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mail_attachments TO sham_definer;

-- Store one downloaded attachment for the caller's own mailbox message.
CREATE OR REPLACE FUNCTION public.mail_attachment_store(
  p_account_id uuid, p_provider_msg_id text, p_filename text,
  p_content_type text, p_sha256 text, p_content_b64 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE acc public.mail_accounts; mid uuid; aid uuid; bytes bytea;
BEGIN
  SELECT * INTO acc FROM public.mail_accounts WHERE id = p_account_id
    AND (user_id = public.app_actor()
      OR (public.app_actor() IS NULL AND provider = 'gmail'
          AND coalesce(current_setting('app.job_name', true), '') = 'gmail-push'));
  IF NOT FOUND THEN RAISE EXCEPTION 'mail attachment: not your mailbox' USING ERRCODE = 'insufficient_privilege'; END IF;
  bytes := decode(p_content_b64, 'base64');
  IF octet_length(bytes) = 0 OR octet_length(bytes) > 10485760 THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT id INTO mid FROM public.mail_messages
   WHERE account_id = acc.id AND provider_msg_id = left(p_provider_msg_id, 500);
  INSERT INTO public.mail_attachments
    (account_id, message_id, provider_msg_id, filename, content_type, size_bytes, sha256, content)
  VALUES (acc.id, mid, left(p_provider_msg_id, 500), left(p_filename, 255),
    left(coalesce(nullif(p_content_type, ''), 'application/octet-stream'), 200),
    octet_length(bytes), p_sha256, bytes)
  ON CONFLICT (account_id, provider_msg_id, sha256, filename)
    DO UPDATE SET message_id = EXCLUDED.message_id, content = EXCLUDED.content,
      size_bytes = EXCLUDED.size_bytes
  RETURNING id INTO aid;
  UPDATE public.mail_messages SET has_attachments = true
   WHERE account_id = acc.id AND provider_msg_id = left(p_provider_msg_id, 500);
  RETURN jsonb_build_object('id', aid, 'size_bytes', octet_length(bytes));
END $$;

CREATE OR REPLACE FUNCTION public.mail_attachments_json(p_message_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'filename', a.filename, 'content_type', a.content_type,
      'size_bytes', a.size_bytes, 'sha256', a.sha256) ORDER BY a.created_at)
    FROM public.mail_attachments a
    JOIN public.mail_accounts acc ON acc.id = a.account_id
   WHERE a.message_id = p_message_id AND acc.user_id = public.app_actor()), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mail_attachment_download(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
BEGIN
  SELECT a.filename, a.content_type, encode(a.content, 'base64') AS content_b64 INTO r
    FROM public.mail_attachments a
    JOIN public.mail_accounts acc ON acc.id = a.account_id
   WHERE a.id = p_id AND acc.user_id = public.app_actor();
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('filename', r.filename, 'content_type', r.content_type,
    'content_b64', r.content_b64);
END $$;

-- Gmail Pub/Sub push receiver door: called only after the service verified
-- Google's OIDC token for the configured audience/service account. Records
-- the newest historyId seen (never advances sync_cursor, so the next sync
-- still reads everything since its own cursor) and emits once on the outbox.
CREATE OR REPLACE FUNCTION public.mail_gmail_push_receive(
  p_email text, p_history_id text, p_message_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE acc public.mail_accounts;
BEGIN
  IF coalesce(p_history_id, '') !~ '^[0-9]+$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO acc FROM public.mail_accounts
   WHERE provider = 'gmail' AND lower(email_address) = lower(p_email)
   ORDER BY updated_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('matched', false); END IF;
  UPDATE public.mail_accounts
     SET gmail_history_id = p_history_id, updated_at = now() WHERE id = acc.id;
  PERFORM set_config('app.job_name', 'gmail-push', true);
  PERFORM public.automation_emit_event('mail', 'mail.gmail.push',
    jsonb_build_object('account_id', acc.id, 'history_id', p_history_id,
      'occurrence_key', 'mail:gmail:push:' || left(p_message_id, 180)),
    'mail:gmail:push:' || left(p_message_id, 180));
  RETURN jsonb_build_object('matched', true, 'account_id', acc.id);
END $$;

-- Pub/Sub receiver config (OFF until audience + service account are set).
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('mail.pubsub', '{"audience":"","service_account":""}'::jsonb,
   'Gmail Pub/Sub push receiver OIDC audience + service account (999844). Empty = receiver off.', now())
ON CONFLICT (key) DO NOTHING;

-- Push sync doors: called by the API only after Google's OIDC token verified
-- against the Settings audience/service account. Each wrapper stamps the
-- gmail-push job context the shared doors check, then delegates — one sync
-- write, one attachment store, one watch emit, no parallel implementation.
CREATE OR REPLACE FUNCTION public.mail_gmail_push_account(p_email text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  RETURN (SELECT jsonb_build_object(
      'id', a.id, 'provider', a.provider, 'email_address', a.email_address,
      'config', a.config, 'status', a.status, 'sync_cursor', a.sync_cursor,
      'last_test_status', a.last_test_status, 'last_test_at', a.last_test_at,
      'last_test_fingerprint', a.last_test_fingerprint,
      'secret_enc', s.secret_enc)
    FROM public.mail_accounts a
    JOIN public.mail_account_secrets s ON s.account_id = a.id
   WHERE a.provider = 'gmail' AND lower(a.email_address) = lower(p_email)
   ORDER BY a.updated_at DESC LIMIT 1);
END $$;

CREATE OR REPLACE FUNCTION public.mail_gmail_push_sync_write(p_account_id uuid, p_kind text,
  p_status text, p_detail text, p_messages jsonb, p_cursor text, p_error text,
  p_conflict_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM set_config('app.job_name', 'gmail-push', true);
  RETURN public.mail_sync_write_v2(p_account_id, p_kind, p_status, p_detail,
    p_messages, p_cursor, p_error, p_conflict_policy);
END $$;

CREATE OR REPLACE FUNCTION public.mail_gmail_push_attachment_store(p_account_id uuid,
  p_provider_msg_id text, p_filename text, p_content_type text, p_sha256 text,
  p_content_b64 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM set_config('app.job_name', 'gmail-push', true);
  RETURN public.mail_attachment_store(p_account_id, p_provider_msg_id, p_filename,
    p_content_type, p_sha256, p_content_b64);
END $$;

CREATE OR REPLACE FUNCTION public.mail_gmail_push_watch_emit(p_account_id uuid,
  p_history_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM set_config('app.job_name', 'gmail-push', true);
  RETURN public.mail_watch_emit(p_account_id, p_history_id);
END $$;

-- Pub/Sub receiver settings screen doors (System Admin only, audited).
CREATE OR REPLACE FUNCTION public.mail_pubsub_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'mail pubsub settings: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'audience', coalesce((SELECT value ->> 'audience' FROM public.settings WHERE key = 'mail.pubsub'), ''),
    'service_account', coalesce((SELECT value ->> 'service_account' FROM public.settings WHERE key = 'mail.pubsub'), ''));
END $$;

CREATE OR REPLACE FUNCTION public.mail_pubsub_settings_save(p_audience text,
  p_service_account text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE aud text := btrim(coalesce(p_audience, '')); svc text := btrim(coalesce(p_service_account, ''));
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'mail pubsub settings: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF (aud = '') <> (svc = '') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF aud <> '' AND aud !~ '^https://[^[:space:]]{1,500}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF svc <> '' AND svc !~ '^[^[:space:]@]+@[^[:space:]@]+\.iam\.gserviceaccount\.com$' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at, updated_by) VALUES
    ('mail.pubsub', jsonb_build_object('audience', aud, 'service_account', svc),
     'Gmail Pub/Sub push receiver OIDC audience + service account (999844). Empty = receiver off.',
     now(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_at = now(), updated_by = public.app_actor();
  PERFORM public.log_audit_write('mail_pubsub_settings', 'setting', 'mail.pubsub', NULL,
    jsonb_build_object('audience', aud, 'service_account', svc, 'enabled', aud <> ''),
    btrim(p_reason));
  RETURN public.mail_pubsub_settings_json();
END $$;

INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('mail.pubsub', 'mail', 'object', '{"audience":"","service_account":""}'::jsonb, 'mail_pubsub_settings_save', '/settings/mail', 'Gmail Pub/Sub push receiver OIDC audience + service account (OFF until both are set in Settings -> Mail).', 'mail attachments/pubsub 999844', now())
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_attachment_store(uuid,text,text,text,text,text)',
    'mail_attachments_json(uuid)', 'mail_attachment_download(uuid)',
    'mail_gmail_push_receive(text,text,text)', 'mail_gmail_push_account(text)',
    'mail_gmail_push_sync_write(uuid,text,text,text,jsonb,text,text,text)',
    'mail_gmail_push_attachment_store(uuid,text,text,text,text,text)',
    'mail_gmail_push_watch_emit(uuid,text)', 'mail_pubsub_settings_json()',
    'mail_pubsub_settings_save(text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
