-- 999688: packages 17 + 49 — SMTP/Graph/EWS/IMAP and Gmail API under one
-- activation contract (Settings -> Integrations & Connectors, OFF by default).
--   * mail_accounts gains the Test Connection record bound to the configuration
--     fingerprint: activation (and every sync/send door in the API) requires a
--     recent successful test of the exact saved config + sealed secret; any
--     edit through mail_account_save clears the record back to draft.
--   * provider 'gmail' joins graph/ews/imap; config may carry cloud,
--     field_mapping, conflict_policy, label_id and pubsub_topic (Gmail watch),
--     and secret-shaped keys are
--     refused in config (secrets live only in the sealed envelope).
--   * mail_messages gains thread_id, labels and custom_fields (Field Mapping
--     targets); inbound mail is applied to this local entity (FK account_id)
--     under the admin conflict policy, with one deduped automation_event_outbox
--     event per message (ids only — no body, subject or secret in the payload).
--   * mail_delivery_log: idempotency claim + retry attempts + dead-letter for
--     outbound mailbox sends, FORCE RLS owner-only, cascades on complete delete.
-- 999688 verified free on the #3023 tree (6394dbff1f10) and in the migration
-- registry 2026-12-27; sorts after 2200/4297/9639 and before the 9997 RLS
-- sweep and the 9998 definer patch. Mirror db/sql/999688_*.sql byte-identical.

-- 1. account test record + gmail provider
ALTER TABLE public.mail_accounts
  ADD COLUMN IF NOT EXISTS config_fingerprint text CHECK (config_fingerprint IS NULL OR char_length(config_fingerprint) BETWEEN 16 AND 128),
  ADD COLUMN IF NOT EXISTS last_test_status text CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'error')),
  ADD COLUMN IF NOT EXISTS last_test_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS last_test_fingerprint text CHECK (last_test_fingerprint IS NULL OR char_length(last_test_fingerprint) BETWEEN 16 AND 128);

DO $$ BEGIN
  ALTER TABLE public.mail_accounts DROP CONSTRAINT IF EXISTS mail_accounts_provider_check;
  ALTER TABLE public.mail_accounts ADD CONSTRAINT mail_accounts_provider_check
    CHECK (provider IN ('graph', 'ews', 'imap', 'gmail'));
END $$;

-- 2. inbound entity: thread, labels, mapped custom fields
ALTER TABLE public.mail_messages
  ADD COLUMN IF NOT EXISTS thread_id text CHECK (thread_id IS NULL OR char_length(thread_id) <= 500),
  ADD COLUMN IF NOT EXISTS labels jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(labels) = 'array'),
  ADD COLUMN IF NOT EXISTS custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(custom_fields) = 'object');

-- 3. delivery log: idempotency, attempts, dead-letter
CREATE TABLE IF NOT EXISTS public.mail_delivery_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES public.mail_accounts(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 240),
  kind            text NOT NULL DEFAULT 'send' CHECK (kind IN ('send')),
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'dead')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  detail          text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
  created_at      timestamptz(6) NOT NULL DEFAULT now(),
  updated_at      timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (account_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS mail_delivery_log_owner_idx ON public.mail_delivery_log (user_id, created_at DESC);
COMMENT ON TABLE public.mail_delivery_log IS '999688 (packages 17/49): mailbox send idempotency claims, retry attempts and dead-letter rows. Owner alone (FORCE RLS); cascades with the account on complete delete.';

ALTER TABLE public.mail_delivery_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_delivery_log FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'mail_delivery_log' AND policyname = 'rls_owner') THEN
    CREATE POLICY rls_owner ON public.mail_delivery_log FOR SELECT TO pmis_app, sham_app USING (public.app_is_seeding() OR user_id = public.app_actor());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'mail_delivery_log' AND policyname = 'rls_door') THEN
    CREATE POLICY rls_door ON public.mail_delivery_log FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'mail_delivery_log' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.mail_delivery_log FOR ALL TO pmis_app, sham_app, pmis_migrator, sham_migrator USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;

-- 4. doors (redefined in place; same signatures, wider contract)
CREATE OR REPLACE FUNCTION mail_my_account() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_build_object('id', a.id, 'provider', a.provider, 'email_address', a.email_address, 'display_name', a.display_name,
    'config', a.config, 'status', a.status, 'last_error', a.last_error, 'last_sync_at', a.last_sync_at, 'created_at', a.created_at,
    'sync_cursor', a.sync_cursor, 'config_fingerprint', a.config_fingerprint,
    'last_test_status', a.last_test_status, 'last_test_at', a.last_test_at,
    'last_test_fingerprint', a.last_test_fingerprint), 'null'::jsonb)
  FROM public.mail_accounts a WHERE a.user_id = public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION mail_account_save(p_provider text, p_address text, p_display text, p_config jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'mail account: a signed-in user only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_provider, '') NOT IN ('graph', 'ews', 'imap', 'gmail') THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'graph, ews, imap or gmail.'); END IF;
  IF p_address IS NULL OR char_length(p_address) > 254 OR position('@' IN coalesce(p_address, '')) < 2 THEN errs := errs || public.reg_err_item('/email_address', 'invalid', 'A mail address.'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN errs := errs || public.reg_err_item('/config', 'invalid', 'An object.'); END IF;
  IF jsonb_typeof(p_config) = 'object' THEN
    FOR k IN SELECT jsonb_object_keys(p_config) LOOP
      IF lower(k) IN ('secret', 'password', 'smtp_password', 'api_key', 'api_key_or_password',
                      'client_secret', 'refresh_token', 'access_token', 'token', 'private_key') THEN
        errs := errs || public.reg_err_item('/config/' || k, 'secret_in_config', 'Secrets are sealed, never stored in config.');
      ELSIF k NOT IN ('tenant_id', 'client_id', 'cloud', 'ews_url', 'host', 'port', 'tls', 'username',
                      'sync_window_days', 'smtp_host', 'smtp_port', 'smtp_tls', 'smtp_username',
                      'field_mapping', 'conflict_policy', 'label_id', 'folder', 'pubsub_topic') THEN
        errs := errs || public.reg_err_item('/config/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
  END IF;
  IF p_config ? 'cloud' AND coalesce(p_config ->> 'cloud', '') NOT IN ('global', 'us_gov', 'china') THEN
    errs := errs || public.reg_err_item('/config/cloud', 'invalid', 'global, us_gov or china.');
  END IF;
  IF p_config ? 'conflict_policy' AND coalesce(p_config ->> 'conflict_policy', '') NOT IN ('provider_wins', 'local_wins', 'manual', 'newest') THEN
    errs := errs || public.reg_err_item('/config/conflict_policy', 'invalid', 'provider_wins, local_wins, manual or newest.');
  END IF;
  IF p_config ? 'field_mapping' AND jsonb_typeof(p_config -> 'field_mapping') <> 'object' THEN
    errs := errs || public.reg_err_item('/config/field_mapping', 'invalid', 'An object of provider field to local field.');
  END IF;
  IF p_config ? 'smtp_host' AND (jsonb_typeof(p_config -> 'smtp_host') <> 'string' OR char_length(p_config ->> 'smtp_host') NOT BETWEEN 1 AND 253) THEN
    errs := errs || public.reg_err_item('/config/smtp_host', 'invalid', 'A host name.');
  END IF;
  IF p_config ? 'smtp_port' AND (jsonb_typeof(p_config -> 'smtp_port') <> 'number' OR (p_config ->> 'smtp_port')::numeric < 1 OR (p_config ->> 'smtp_port')::numeric > 65535
      OR (p_config ->> 'smtp_port')::numeric <> trunc((p_config ->> 'smtp_port')::numeric)) THEN
    errs := errs || public.reg_err_item('/config/smtp_port', 'invalid', 'A port 1 to 65535.');
  END IF;
  IF p_config ? 'smtp_tls' AND (jsonb_typeof(p_config -> 'smtp_tls') <> 'string' OR (p_config ->> 'smtp_tls') NOT IN ('none', 'starttls', 'tls')) THEN
    errs := errs || public.reg_err_item('/config/smtp_tls', 'invalid', 'none, starttls or tls.');
  END IF;
  IF p_config ? 'pubsub_topic' AND coalesce(p_config ->> 'pubsub_topic', '') <> ''
     AND (p_config ->> 'pubsub_topic') !~ '^projects/[A-Za-z0-9][A-Za-z0-9_-]{0,62}/topics/[A-Za-z0-9][A-Za-z0-9._~%+-]{0,254}$' THEN
    errs := errs || public.reg_err_item('/config/pubsub_topic', 'invalid', 'projects/<project>/topics/<topic>, or empty for polling only.');
  END IF;
  IF p_config ? 'sync_window_days' AND (jsonb_typeof(p_config -> 'sync_window_days') <> 'number'
      OR (p_config ->> 'sync_window_days')::numeric < 1 OR (p_config ->> 'sync_window_days')::numeric > 365
      OR (p_config ->> 'sync_window_days')::numeric <> trunc((p_config ->> 'sync_window_days')::numeric)) THEN
    errs := errs || public.reg_err_item('/config/sync_window_days', 'invalid', 'A whole number of days, 1 to 365.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  -- Any save is a draft: the previous test record is void until the new
  -- settings pass Test Connection and the activation door opens.
  INSERT INTO public.mail_accounts (user_id, provider, email_address, display_name, config, status, updated_at)
  VALUES (me, p_provider, lower(btrim(p_address)), left(coalesce(p_display, ''), 200), p_config, 'pending', now())
  ON CONFLICT (user_id) DO UPDATE SET provider = EXCLUDED.provider, email_address = EXCLUDED.email_address, display_name = EXCLUDED.display_name,
    config = EXCLUDED.config, status = 'pending', last_error = NULL, sync_cursor = NULL,
    config_fingerprint = NULL, last_test_status = NULL, last_test_at = NULL, last_test_fingerprint = NULL,
    updated_at = now();
  PERFORM public.log_audit_write('mail_account_save', 'mail_account', me::text, NULL, public.mail_my_account(), 'mailbox draft saved');
  RETURN public.mail_my_account();
END $$;

CREATE OR REPLACE FUNCTION mail_connector_test_record(p_account_id uuid, p_fingerprint text, p_status text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_status, '') NOT IN ('ok', 'error') OR char_length(coalesce(p_fingerprint, '')) NOT BETWEEN 16 AND 128 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fingerprint', 'invalid', 'A test fingerprint and ok/error.')));
  END IF;
  UPDATE public.mail_accounts
     SET config_fingerprint = p_fingerprint, last_test_status = p_status,
         last_test_at = now(), last_test_fingerprint = p_fingerprint, updated_at = now()
   WHERE id = p_account_id AND user_id = public.app_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'mail test: not your mailbox' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.log_audit_write('mail_test_connection', 'mail_account', p_account_id::text, NULL,
    jsonb_build_object('status', p_status), 'mailbox test connection');
  RETURN public.mail_my_account();
END $$;

CREATE OR REPLACE FUNCTION mail_account_activate(p_account_id uuid, p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE acc public.mail_accounts;
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO acc FROM public.mail_accounts WHERE id = p_account_id AND user_id = public.app_actor() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'mail activate: not your mailbox' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF acc.last_test_status IS DISTINCT FROM 'ok'
     OR acc.last_test_fingerprint IS DISTINCT FROM p_fingerprint
     OR acc.last_test_at IS NULL OR acc.last_test_at < now() - interval '24 hours' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/', 'test_connection_required',
        'A recent successful Test Connection for the exact current settings is required before activation.')));
  END IF;
  UPDATE public.mail_accounts SET status = 'active', last_error = NULL, updated_at = now() WHERE id = acc.id;
  PERFORM public.log_audit_write('mail_account_activate', 'mail_account', acc.id::text, NULL,
    jsonb_build_object('provider', acc.provider), 'mailbox activated');
  RETURN public.mail_my_account();
END $$;

CREATE OR REPLACE FUNCTION mail_delivery_claim(p_account_id uuid, p_key text, p_kind text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.mail_delivery_log; inserted boolean := false;
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mail_accounts WHERE id = p_account_id AND user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'mail delivery: not your mailbox' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.mail_delivery_log (user_id, account_id, idempotency_key, kind)
  VALUES (public.app_actor(), p_account_id, left(p_key, 240), coalesce(nullif(p_kind, ''), 'send'))
  ON CONFLICT (account_id, idempotency_key) DO NOTHING
  RETURNING * INTO row;
  IF row.id IS NOT NULL THEN inserted := true;
  ELSE SELECT * INTO row FROM public.mail_delivery_log WHERE account_id = p_account_id AND idempotency_key = left(p_key, 240);
  END IF;
  RETURN jsonb_build_object('claimed', inserted, 'status', row.status, 'attempts', row.attempts);
END $$;

CREATE OR REPLACE FUNCTION mail_delivery_finish(p_account_id uuid, p_key text, p_status text, p_attempts integer, p_detail text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.mail_delivery_log;
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_status, '') NOT IN ('sent', 'failed', 'dead') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'sent, failed or dead.')));
  END IF;
  UPDATE public.mail_delivery_log
     SET status = p_status, attempts = greatest(coalesce(p_attempts, 0), 0),
         detail = left(coalesce(p_detail, ''), 1000), updated_at = now()
   WHERE account_id = p_account_id AND idempotency_key = left(p_key, 240) AND user_id = public.app_actor()
  RETURNING * INTO row;
  IF NOT FOUND THEN RAISE EXCEPTION 'mail delivery: not your delivery' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status = 'dead' THEN
    PERFORM public.automation_emit_event('mail', 'delivery_dead',
      jsonb_build_object('account_id', p_account_id, 'delivery_id', row.id,
        'occurrence_key', 'mail-dead:' || row.id::text),
      'mail-dead:' || row.id::text);
  END IF;
  RETURN jsonb_build_object('status', row.status, 'attempts', row.attempts);
END $$;

CREATE OR REPLACE FUNCTION mail_delivery_log_json(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb) FROM (
    SELECT l.id, l.kind, l.status, l.attempts, l.detail, l.created_at, l.updated_at
    FROM public.mail_delivery_log l
    WHERE l.user_id = public.app_actor() ORDER BY l.created_at DESC
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 200)) rows);
END $$;

-- Sync write v2: conflict policy on the local entity + one deduped outbox
-- event per inbound message. The payload carries ids only.
CREATE OR REPLACE FUNCTION mail_sync_write_v2(p_account_id uuid, p_kind text, p_status text, p_detail text,
  p_messages jsonb, p_cursor text, p_error text, p_conflict_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE acc public.mail_accounts; n int := 0; msg jsonb; existing public.mail_messages; dedupe text;
  push_ctx boolean := public.app_actor() IS NULL
    AND coalesce(current_setting('app.job_name', true), '') = 'gmail-push';
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  -- Verified Gmail Pub/Sub push (999844 wrapper sets app.job_name only after
  -- the API checked Google's OIDC token): no session exists, so the owner
  -- check becomes provider='gmail' on this exact account. Every other
  -- caller still needs mail.self and ownership.
  IF NOT push_ctx AND NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO acc FROM public.mail_accounts WHERE id = p_account_id
    AND ((push_ctx AND provider = 'gmail') OR user_id = public.app_actor());
  IF NOT FOUND THEN RAISE EXCEPTION 'mail sync: not your mailbox' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_kind, '') NOT IN ('connect', 'sync', 'send') OR coalesce(p_status, '') NOT IN ('ok', 'error') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'connect, sync or send, ok or error.')));
  END IF;
  IF coalesce(p_conflict_policy, 'manual') NOT IN ('provider_wins', 'local_wins', 'manual', 'newest') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/conflict_policy', 'invalid', 'provider_wins, local_wins, manual or newest.')));
  END IF;
  IF p_status = 'ok' AND jsonb_typeof(p_messages) = 'array' THEN
    FOR msg IN SELECT * FROM jsonb_array_elements(p_messages) LOOP
      SELECT * INTO existing FROM public.mail_messages
       WHERE account_id = acc.id AND provider_msg_id = left(msg ->> 'id', 500);
      IF existing.id IS NOT NULL AND coalesce(p_conflict_policy, 'manual') IN ('local_wins', 'manual')
         AND (existing.subject IS DISTINCT FROM left(coalesce(msg ->> 'subject', ''), 500)
              OR existing.body_text IS DISTINCT FROM coalesce(msg ->> 'body_text', '')) THEN
        IF p_conflict_policy = 'manual' THEN
          UPDATE public.mail_messages
             SET custom_fields = coalesce(custom_fields, '{}'::jsonb) || jsonb_build_object('_conflict', true),
                 synced_at = now()
           WHERE id = existing.id;
        END IF;
        n := n + 1;
        CONTINUE;
      END IF;
      INSERT INTO public.mail_messages (user_id, account_id, provider_msg_id, folder, subject, from_address,
        to_addresses, cc_addresses, snippet, body_text, body_html, received_at, is_read, has_attachments,
        thread_id, labels, custom_fields, synced_at)
      VALUES (acc.user_id, acc.id, left(msg ->> 'id', 500), left(coalesce(msg ->> 'folder', 'inbox'), 60),
        left(coalesce(msg ->> 'subject', ''), 500), left(coalesce(msg ->> 'from', ''), 500),
        coalesce(msg -> 'to', '[]'::jsonb), coalesce(msg -> 'cc', '[]'::jsonb),
        left(coalesce(msg ->> 'snippet', ''), 500), coalesce(msg ->> 'body_text', ''), msg ->> 'body_html',
        coalesce((msg ->> 'received_at')::timestamptz, now()), coalesce((msg ->> 'is_read')::boolean, false),
        coalesce((msg ->> 'has_attachments')::boolean, false), left(msg ->> 'thread_id', 500),
        coalesce(msg -> 'labels', '[]'::jsonb), coalesce(msg -> 'custom_fields', '{}'::jsonb), now())
      ON CONFLICT (account_id, provider_msg_id) DO UPDATE SET
        folder = EXCLUDED.folder, subject = EXCLUDED.subject, snippet = EXCLUDED.snippet,
        body_text = EXCLUDED.body_text, body_html = EXCLUDED.body_html,
        is_read = public.mail_messages.is_read OR EXCLUDED.is_read,
        has_attachments = EXCLUDED.has_attachments, thread_id = EXCLUDED.thread_id,
        labels = EXCLUDED.labels, custom_fields = EXCLUDED.custom_fields, synced_at = now()
      WHERE coalesce(p_conflict_policy, 'manual') = 'provider_wins'
         OR (p_conflict_policy = 'newest' AND EXCLUDED.received_at >= public.mail_messages.received_at)
         OR (coalesce(p_conflict_policy, 'manual') IN ('local_wins', 'manual')
             AND public.mail_messages.subject IS NOT DISTINCT FROM EXCLUDED.subject
             AND public.mail_messages.body_text IS NOT DISTINCT FROM EXCLUDED.body_text);
      dedupe := 'mail-in:' || acc.id::text || ':' || left(msg ->> 'id', 180);
      PERFORM public.automation_emit_event('mail', 'message_received',
        jsonb_build_object('account_id', acc.id, 'provider', acc.provider,
          'provider_msg_id', left(msg ->> 'id', 180), 'occurrence_key', dedupe),
        dedupe);
      n := n + 1;
    END LOOP;
    UPDATE public.mail_accounts SET status = 'active', last_error = NULL, last_sync_at = now(),
      sync_cursor = left(coalesce(p_cursor, sync_cursor), 4000), updated_at = now() WHERE id = acc.id;
  ELSE
    UPDATE public.mail_accounts SET status = CASE WHEN p_status = 'error' THEN 'error' ELSE status END,
      last_error = left(coalesce(p_error, ''), 1000), updated_at = now() WHERE id = acc.id;
  END IF;
  INSERT INTO public.mail_sync_log (user_id, account_id, kind, status, detail)
  VALUES (acc.user_id, acc.id, p_kind, p_status, left(coalesce(p_detail, ''), 1000));
  IF p_kind = 'send' THEN
    PERFORM public.log_audit_write('mail_send', 'mail_account', acc.id::text, NULL,
      jsonb_build_object('status', p_status, 'detail', left(coalesce(p_detail, ''), 200)), 'mailbox send');
  END IF;
  RETURN jsonb_build_object('stored', n, 'status', p_status);
END $$;

-- Complete delete (lifecycle end): the account row goes and the sealed
-- secret, stored messages, attachments, sync log and delivery log cascade
-- with it through their FKs. Nothing is kept; reconnecting starts clean.
-- 2200 defined mail_account_off() RETURNS void; the return type widens to
-- jsonb here, which CREATE OR REPLACE cannot do — drop first (grants are
-- re-applied in section 5 below).
DROP FUNCTION IF EXISTS public.mail_account_off();
CREATE OR REPLACE FUNCTION mail_account_off() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); gone uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'mail account: a signed-in user only' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.mail_accounts WHERE user_id = me RETURNING id INTO gone;
  IF gone IS NOT NULL THEN
    PERFORM public.log_audit_write('mail_account_delete', 'mail_account', gone::text, NULL,
      jsonb_build_object('deleted', true), 'mailbox complete delete');
  END IF;
  RETURN jsonb_build_object('deleted', gone IS NOT NULL);
END $$;

-- 5. grants: the door convention, nothing wider
GRANT SELECT ON public.mail_delivery_log TO pmis_app;
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'mail_my_account()', 'mail_account_save(text,text,text,jsonb)',
    'mail_connector_test_record(uuid,text,text)', 'mail_account_activate(uuid,text)',
    'mail_delivery_claim(uuid,text,text)', 'mail_delivery_finish(uuid,text,text,integer,text)',
    'mail_delivery_log_json(integer)', 'mail_account_off()',
    'mail_sync_write_v2(uuid,text,text,text,jsonb,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mail_my_account(), mail_account_save(text,text,text,jsonb),
      mail_connector_test_record(uuid,text,text), mail_account_activate(uuid,text),
      mail_delivery_claim(uuid,text,text), mail_delivery_finish(uuid,text,text,integer,text),
      mail_delivery_log_json(integer), mail_account_off(),
      mail_sync_write_v2(uuid,text,text,text,jsonb,text,text,text) TO pmis_app;
  END IF;
END $$;

-- 6. data reset: the delivery log joins the mail KEEP list (2200 pattern)
DO $$ DECLARE def text; anchor text := '''mail_sync_log'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''mail_delivery_log''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one mail_sync_log row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''mail_delivery_log''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.mail_delivery_log TO pmis_reset_owner;

-- 7. transport store: provider keys + test stamp in config, draft readable
--    by the in-server sender door (enabled flag carried, code enforces it).
DO $do$ DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_notification_transport(text,boolean,jsonb,text,boolean,text,integer)'::regprocedure);
  IF def IS NULL THEN RAISE EXCEPTION '999688: admin_save_notification_transport not found'; END IF;
  IF position('''_test''' IN def) = 0 THEN
    def := replace(def,
      '''host'', ''port'', ''tls'', ''from'', ''username'', ''verify_certificate'', ''timeout_ms'', ''helo_name'', ''allow_plain_auth''',
      '''host'', ''port'', ''tls'', ''from'', ''username'', ''verify_certificate'', ''timeout_ms'', ''helo_name'', ''allow_plain_auth'', ''provider'', ''from_name'', ''domain'', ''api_base'', ''tenant_id'', ''client_id'', ''cloud'', ''_test''');
    EXECUTE def;
  END IF;
END $do$;

CREATE OR REPLACE FUNCTION notification_transport_runtime(p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
      'channel', t.channel, 'enabled', t.enabled, 'config', t.config, 'secret_enc', t.secret_enc)
  FROM public.notification_transport_settings t WHERE t.channel = p_channel
$$;
DO $$ BEGIN
  ALTER FUNCTION notification_transport_runtime(text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION notification_transport_runtime(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION notification_transport_runtime(text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notification_transport_runtime(text) TO pmis_app;
  END IF;
END $$;

-- Outlook/Gmail are complete API providers for the enable check, like
-- Resend/SendGrid/Mailgun before them (999531 pattern, in place).
DO $do$ DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_notification_transport(text,boolean,jsonb,text,boolean,text,integer)'::regprocedure);
  IF position('''gmail''' IN def) = 0 THEN
    def := replace(def,
      '''resend'', ''sendgrid'', ''mailgun''',
      '''resend'', ''sendgrid'', ''mailgun'', ''outlook'', ''gmail''');
    EXECUTE def;
  END IF;
END $do$;
