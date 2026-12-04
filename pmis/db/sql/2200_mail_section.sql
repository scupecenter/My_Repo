-- 2200_mail_section (work item M5): the per-employee company mailbox inside the system.
--
--   * Setting mail.module = {"enabled": false}, guarded like every guarded key; changed only through admin_set_mail_module (System Admin, reason,
--     step-up, If-Match, audit). OFF by default; while off the mail doors refuse (the module state door, the admin doors and the account disconnect stay open) and the web section hides itself.
--   * Table mail_accounts: one mailbox per employee (provider graph | ews | imap, address, non-secret config, sync state). Row security: the owner
--     reads and changes only their own row; nobody else (no manager, no admin) reads another's mailbox.
--   * Table mail_account_secrets: the OAuth tokens / passwords of a mailbox as API-side AES-256-GCM ciphertext (envelope v1:, the account id is the
--     authenticated data; the plaintext never reaches the database). Definer-only policy; pmis_app gets NO grant: the doors alone touch it.
--   * Table mail_messages: the synced mail cache of a mailbox (sanitized bodies, one row per provider message). Row security: the owner alone.
--   * Table mail_message_attachments: one row per kept attachment; the bytes live in the document store and pass the same scan pipeline (scan_status).
--   * Table mail_sync_log: sync and send events of a mailbox (the audit of sends and sync errors; sends also land in audit_log as mail_send).
--   * Tables mail_shared_inboxes / mail_shared_members / mail_shared_items: the shared-inbox queue sub-module. Members read; claim and done go
--     through doors so one item is claimed once.
--   * Doors: mail_module_json, admin_set_mail_module, mail_my_account, mail_account_save, mail_account_off, mail_secret_put, mail_secret_take,
--     mail_messages_json, mail_message_one, mail_message_mark, mail_sync_write, mail_sync_log_json, mail_shared_json, admin_mail_shared_save,
--     mail_shared_claim, mail_shared_done. Writes go through the doors; pmis_app keeps SELECT on the owner-checked tables only where RLS limits it.
--   * Data reset: the eight tables join the KEEP list of data_reset_plan (patched in place); a reset of operational data does not touch mail.
--   * IMAP accounts send over SMTP (config smtp_host/smtp_port/smtp_tls, an optional smtp_username; an optional separate SMTP
--     password lives in the same encrypted envelope). Graph and EWS send over their own protocol.
--   * Permission key mail.self: every mail door requires it (System Admin passes app_can always); no grant is seeded,
--     a System Admin grants it per role in the Matrix (the 0702 notice lists it until then). No grant outside the door convention.

SELECT set_config('app.region_ids', '*', true);

-- 1. the module switch
INSERT INTO settings (key, value, description, updated_at)
VALUES ('mail.module', '{"version": 0, "enabled": false}'::jsonb,
        'Mail section (2200): the per-employee company mailbox, off by default. Changed only through admin_set_mail_module.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_mail_module ON settings;
DROP TRIGGER IF EXISTS b_settings_mail_module_update ON settings;
DROP TRIGGER IF EXISTS b_settings_mail_module_delete ON settings;
CREATE TRIGGER b_settings_mail_module BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'mail.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mail_module_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'mail.module' OR NEW.key = 'mail.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mail_module_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'mail.module') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION mail_module_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'mail.module'
$$;

CREATE OR REPLACE FUNCTION mail_module_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'version', coalesce((s.value ->> 'version')::int, 0),
                            'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'mail.module'
$$;

CREATE OR REPLACE FUNCTION admin_set_mail_module(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'mail module: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'mail.module' FOR UPDATE;
  v := coalesce(((SELECT value FROM public.settings WHERE key = 'mail.module') ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(to_jsonb(p_enabled)) IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now()
  WHERE key = 'mail.module';
  PERFORM public.log_audit_write('mail_module_update', 'setting', 'mail.module', jsonb_build_object('enabled', NOT p_enabled), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.mail_module_json();
END $$;

-- 2. the tables
CREATE TABLE IF NOT EXISTS mail_accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  provider      text NOT NULL CHECK (provider IN ('graph', 'ews', 'imap')),
  email_address text NOT NULL CHECK (char_length(email_address) BETWEEN 3 AND 254 AND position('@' IN email_address) > 1),
  display_name  text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 200),
  config        jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object' AND char_length(config::text) <= 8000),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'error', 'off')),
  last_error    text CHECK (last_error IS NULL OR char_length(last_error) <= 1000),
  sync_cursor   text CHECK (sync_cursor IS NULL OR char_length(sync_cursor) <= 4000),
  last_sync_at  timestamptz(6),
  created_at    timestamptz(6) NOT NULL DEFAULT now(),
  updated_at    timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE mail_accounts IS 'M5 (2200): one company mailbox per employee. The owner alone reads and changes it (RLS); tokens live in mail_account_secrets.';

CREATE TABLE IF NOT EXISTS mail_account_secrets (
  account_id  uuid PRIMARY KEY REFERENCES mail_accounts(id) ON DELETE CASCADE,
  secret_enc  text NOT NULL CHECK (secret_enc LIKE 'v1:%' AND char_length(secret_enc) <= 8000),
  updated_at  timestamptz(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE mail_account_secrets IS 'M5 (2200): mailbox tokens/passwords as API-side AES-256-GCM ciphertext (AAD = account id). Definer-only; pmis_app has no grant.';

CREATE TABLE IF NOT EXISTS mail_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
  provider_msg_id text NOT NULL CHECK (char_length(provider_msg_id) BETWEEN 1 AND 500),
  folder          text NOT NULL DEFAULT 'inbox' CHECK (char_length(folder) BETWEEN 1 AND 60),
  subject         text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 500),
  from_address    text NOT NULL DEFAULT '' CHECK (char_length(from_address) <= 500),
  to_addresses    jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(to_addresses) = 'array'),
  cc_addresses    jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cc_addresses) = 'array'),
  snippet         text NOT NULL DEFAULT '' CHECK (char_length(snippet) <= 500),
  body_text       text NOT NULL DEFAULT '' CHECK (char_length(body_text) <= 100000),
  body_html       text CHECK (body_html IS NULL OR char_length(body_html) <= 200000),
  received_at     timestamptz(6) NOT NULL,
  is_read         boolean NOT NULL DEFAULT false,
  has_attachments boolean NOT NULL DEFAULT false,
  synced_at       timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (account_id, provider_msg_id)
);
CREATE INDEX IF NOT EXISTS mail_messages_owner_idx ON mail_messages (user_id, folder, received_at DESC);
COMMENT ON TABLE mail_messages IS 'M5 (2200): the synced mail cache, one row per provider message; bodies sanitized API-side before the door. The owner alone (RLS).';

CREATE TABLE IF NOT EXISTS mail_message_attachments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id  uuid NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
  filename    text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 300),
  mime_type   text NOT NULL DEFAULT 'application/octet-stream' CHECK (char_length(mime_type) <= 120),
  size_bytes  bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 52428800),
  storage_key text NOT NULL CHECK (char_length(storage_key) BETWEEN 1 AND 500),
  created_at  timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (message_id, storage_key)
);
COMMENT ON TABLE mail_message_attachments IS 'M5 (2200): one row per kept attachment; the bytes are in the document store and pass its scan pipeline. The owner alone (RLS).';

CREATE TABLE IF NOT EXISTS mail_sync_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id uuid REFERENCES mail_accounts(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('connect', 'sync', 'send')),
  status     text NOT NULL CHECK (status IN ('ok', 'error')),
  detail     text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_sync_log_owner_idx ON mail_sync_log (user_id, created_at DESC);
COMMENT ON TABLE mail_sync_log IS 'M5 (2200): connect/sync/send events of a mailbox (the audit of sync errors; sends also land in audit_log).';

CREATE TABLE IF NOT EXISTS mail_shared_inboxes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  address    text NOT NULL CHECK (char_length(address) BETWEEN 3 AND 254 AND position('@' IN address) > 1),
  created_by uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (address)
);
COMMENT ON TABLE mail_shared_inboxes IS 'M5 (2200): the shared-inbox queue sub-module: one row per shared address.';

CREATE TABLE IF NOT EXISTS mail_shared_members (
  inbox_id uuid NOT NULL REFERENCES mail_shared_inboxes(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (inbox_id, user_id)
);
COMMENT ON TABLE mail_shared_members IS 'M5 (2200): who works a shared inbox.';

CREATE TABLE IF NOT EXISTS mail_shared_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inbox_id     uuid NOT NULL REFERENCES mail_shared_inboxes(id) ON DELETE CASCADE,
  subject      text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 500),
  from_address text NOT NULL DEFAULT '' CHECK (char_length(from_address) <= 500),
  body_text    text NOT NULL DEFAULT '' CHECK (char_length(body_text) <= 100000),
  received_at  timestamptz(6) NOT NULL DEFAULT now(),
  state        text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'claimed', 'done')),
  claimed_by   uuid, claimed_at timestamptz(6), done_by uuid, done_at timestamptz(6),
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  created_at   timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_shared_items_queue_idx ON mail_shared_items (inbox_id, state, received_at DESC);
COMMENT ON TABLE mail_shared_items IS 'M5 (2200): one mail of a shared inbox; claim and done go through doors so an item is claimed once.';

ALTER TABLE mail_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_account_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_account_secrets FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_message_attachments FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_sync_log FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_shared_inboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_shared_inboxes FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_shared_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_shared_members FORCE ROW LEVEL SECURITY;
ALTER TABLE mail_shared_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE mail_shared_items FORCE ROW LEVEL SECURITY;

CREATE POLICY rls_owner ON mail_accounts FOR SELECT USING (app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_owner_write ON mail_accounts FOR UPDATE USING (user_id = public.app_actor()) WITH CHECK (user_id = public.app_actor());
CREATE POLICY rls_door ON mail_accounts FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_accounts FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_door ON mail_account_secrets FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_account_secrets FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_owner ON mail_messages FOR SELECT USING (app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_owner_write ON mail_messages FOR UPDATE USING (user_id = public.app_actor()) WITH CHECK (user_id = public.app_actor());
CREATE POLICY rls_door ON mail_messages FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_messages FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_owner ON mail_message_attachments FOR SELECT USING (app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_door ON mail_message_attachments FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_message_attachments FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_owner ON mail_sync_log FOR SELECT USING (app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_door ON mail_sync_log FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_sync_log FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_member ON mail_shared_inboxes FOR SELECT USING (app_is_seeding() OR public.app_actor_is_system_admin() OR EXISTS (SELECT 1 FROM mail_shared_members m WHERE m.inbox_id = id AND m.user_id = public.app_actor()));
CREATE POLICY rls_door ON mail_shared_inboxes FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_shared_inboxes FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_member ON mail_shared_members FOR SELECT USING (app_is_seeding() OR public.app_actor_is_system_admin() OR user_id = public.app_actor() OR EXISTS (SELECT 1 FROM mail_shared_members s WHERE s.inbox_id = mail_shared_members.inbox_id AND s.user_id = public.app_actor()));
CREATE POLICY rls_door ON mail_shared_members FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_shared_members FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE POLICY rls_member ON mail_shared_items FOR SELECT USING (app_is_seeding() OR public.app_actor_is_system_admin() OR EXISTS (SELECT 1 FROM mail_shared_members m WHERE m.inbox_id = mail_shared_items.inbox_id AND m.user_id = public.app_actor()));
CREATE POLICY rls_door ON mail_shared_items FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_seed_write ON mail_shared_items FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 3. the doors
CREATE OR REPLACE FUNCTION mail_my_account() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_build_object('id', a.id, 'provider', a.provider, 'email_address', a.email_address, 'display_name', a.display_name,
    'config', a.config, 'status', a.status, 'last_error', a.last_error, 'last_sync_at', a.last_sync_at, 'created_at', a.created_at), 'null'::jsonb)
  FROM public.mail_accounts a WHERE a.user_id = public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION mail_account_save(p_provider text, p_address text, p_display text, p_config jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'mail account: a signed-in user only' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_provider, '') NOT IN ('graph', 'ews', 'imap') THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'graph, ews or imap.'); END IF;
  IF p_address IS NULL OR char_length(p_address) > 254 OR position('@' IN coalesce(p_address, '')) < 2 THEN errs := errs || public.reg_err_item('/email_address', 'invalid', 'A mail address.'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN errs := errs || public.reg_err_item('/config', 'invalid', 'An object.'); END IF;
  IF jsonb_typeof(p_config) = 'object' THEN
    FOR k IN SELECT jsonb_object_keys(p_config) LOOP
      IF k NOT IN ('tenant_id', 'client_id', 'ews_url', 'host', 'port', 'tls', 'username', 'sync_window_days', 'smtp_host', 'smtp_port', 'smtp_tls', 'smtp_username') THEN errs := errs || public.reg_err_item('/config/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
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
  IF p_config ? 'smtp_username' AND (jsonb_typeof(p_config -> 'smtp_username') <> 'string' OR char_length(p_config ->> 'smtp_username') > 200) THEN
    errs := errs || public.reg_err_item('/config/smtp_username', 'invalid', 'Text up to 200 characters.');
  END IF;
  IF p_config ? 'sync_window_days' AND (jsonb_typeof(p_config -> 'sync_window_days') <> 'number'
      OR (p_config ->> 'sync_window_days')::numeric < 1 OR (p_config ->> 'sync_window_days')::numeric > 365
      OR (p_config ->> 'sync_window_days')::numeric <> trunc((p_config ->> 'sync_window_days')::numeric)) THEN
    errs := errs || public.reg_err_item('/config/sync_window_days', 'invalid', 'A whole number of days, 1 to 365: the employee chooses the sync window.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.mail_accounts (user_id, provider, email_address, display_name, config, status, updated_at)
  VALUES (me, p_provider, lower(btrim(p_address)), left(coalesce(p_display, ''), 200), p_config, 'pending', now())
  ON CONFLICT (user_id) DO UPDATE SET provider = EXCLUDED.provider, email_address = EXCLUDED.email_address, display_name = EXCLUDED.display_name,
    config = EXCLUDED.config, status = 'pending', last_error = NULL, sync_cursor = NULL, updated_at = now();
  PERFORM public.log_audit_write('mail_account_save', 'mail_account', me::text, NULL, public.mail_my_account(), 'mailbox connected');
  RETURN public.mail_my_account();
END $$;

CREATE OR REPLACE FUNCTION mail_account_off() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'mail account: a signed-in user only' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.mail_accounts WHERE user_id = public.app_actor();
  PERFORM public.log_audit_write('mail_account_off', 'mail_account', public.app_actor()::text, NULL, NULL, 'mailbox disconnected');
END $$;

CREATE OR REPLACE FUNCTION mail_secret_put(p_account_id uuid, p_secret_enc text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mail_accounts WHERE id = p_account_id AND user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'mail secret: not your mailbox' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_secret_enc IS NULL OR p_secret_enc NOT LIKE 'v1:%' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/secret', 'invalid', 'Encrypted.'))); END IF;
  INSERT INTO public.mail_account_secrets (account_id, secret_enc, updated_at) VALUES (p_account_id, p_secret_enc, now())
  ON CONFLICT (account_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, updated_at = now();
END $$;

CREATE OR REPLACE FUNCTION mail_secret_take(p_account_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT s.secret_enc FROM public.mail_account_secrets s JOIN public.mail_accounts a ON a.id = s.account_id
  WHERE s.account_id = p_account_id AND a.user_id = public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION mail_messages_json(p_folder text, p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (
  WITH rows AS (
    SELECT m.id, m.folder, m.subject, m.from_address, m.to_addresses, m.cc_addresses, m.snippet, m.received_at, m.is_read, m.has_attachments
    FROM public.mail_messages m
    WHERE m.user_id = public.app_actor() AND m.folder = left(coalesce(p_folder, 'inbox'), 60)
      AND (p_before IS NULL OR m.received_at < p_before)
    ORDER BY m.received_at DESC, m.id DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200))
  SELECT coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb) FROM rows
  );
END $$;

CREATE OR REPLACE FUNCTION mail_message_one(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('id', m.id, 'folder', m.folder, 'subject', m.subject, 'from_address', m.from_address, 'to_addresses', m.to_addresses,
    'cc_addresses', m.cc_addresses, 'body_text', m.body_text, 'body_html', m.body_html, 'received_at', m.received_at, 'is_read', m.is_read,
    'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'filename', t.filename, 'mime_type', t.mime_type, 'size_bytes', t.size_bytes))
      FROM public.mail_message_attachments t WHERE t.message_id = m.id), '[]'::jsonb))
  FROM public.mail_messages m WHERE m.id = p_id AND m.user_id = public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION mail_message_mark(p_id uuid, p_read boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.mail_messages SET is_read = coalesce(p_read, true) WHERE id = p_id AND user_id = public.app_actor();
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

CREATE OR REPLACE FUNCTION mail_sync_write(p_account_id uuid, p_kind text, p_status text, p_detail text, p_messages jsonb, p_cursor text, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE acc public.mail_accounts; n int := 0; msg jsonb; mid uuid;
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO acc FROM public.mail_accounts WHERE id = p_account_id AND user_id = public.app_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'mail sync: not your mailbox' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(p_kind, '') NOT IN ('connect', 'sync', 'send') OR coalesce(p_status, '') NOT IN ('ok', 'error') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'connect, sync or send, ok or error.')));
  END IF;
  IF p_status = 'ok' AND jsonb_typeof(p_messages) = 'array' THEN
    FOR msg IN SELECT * FROM jsonb_array_elements(p_messages) LOOP
      INSERT INTO public.mail_messages (user_id, account_id, provider_msg_id, folder, subject, from_address, to_addresses, cc_addresses, snippet, body_text, body_html, received_at, has_attachments, synced_at)
      VALUES (acc.user_id, acc.id, left(msg ->> 'id', 500), left(coalesce(msg ->> 'folder', 'inbox'), 60), left(coalesce(msg ->> 'subject', ''), 500),
        left(coalesce(msg ->> 'from', ''), 500), coalesce(msg -> 'to', '[]'::jsonb), coalesce(msg -> 'cc', '[]'::jsonb), left(coalesce(msg ->> 'snippet', ''), 500),
        coalesce(msg ->> 'body_text', ''), msg ->> 'body_html', coalesce((msg ->> 'received_at')::timestamptz, now()), coalesce((msg ->> 'has_attachments')::boolean, false), now())
      ON CONFLICT (account_id, provider_msg_id) DO UPDATE SET folder = EXCLUDED.folder, subject = EXCLUDED.subject, snippet = EXCLUDED.snippet,
        body_text = EXCLUDED.body_text, body_html = EXCLUDED.body_html, is_read = public.mail_messages.is_read OR coalesce((msg ->> 'is_read')::boolean, false),
        has_attachments = EXCLUDED.has_attachments, synced_at = now();
      n := n + 1;
    END LOOP;
    UPDATE public.mail_accounts SET status = 'active', last_error = NULL, last_sync_at = now(), sync_cursor = left(coalesce(p_cursor, sync_cursor), 4000), updated_at = now() WHERE id = acc.id;
  ELSE
    UPDATE public.mail_accounts SET status = CASE WHEN p_status = 'error' THEN 'error' ELSE status END, last_error = left(coalesce(p_error, ''), 1000), updated_at = now() WHERE id = acc.id;
  END IF;
  INSERT INTO public.mail_sync_log (user_id, account_id, kind, status, detail) VALUES (acc.user_id, acc.id, p_kind, p_status, left(coalesce(p_detail, ''), 1000));
  IF p_kind = 'send' THEN
    PERFORM public.log_audit_write('mail_send', 'mail_account', acc.id::text, NULL,
      jsonb_build_object('status', p_status, 'detail', left(coalesce(p_detail, ''), 200)), 'mailbox send');
  END IF;
  RETURN jsonb_build_object('stored', n, 'status', p_status);
END $$;

CREATE OR REPLACE FUNCTION mail_sync_log_json(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb) FROM (
    SELECT l.id, l.kind, l.status, l.detail, l.created_at FROM public.mail_sync_log l
    WHERE l.user_id = public.app_actor() ORDER BY l.created_at DESC LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)) rows);
END $$;

CREATE OR REPLACE FUNCTION mail_attachment_bind(p_message_id uuid, p_filename text, p_mime text, p_size bigint, p_storage_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE mid uuid;
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mail_messages WHERE id = p_message_id AND user_id = public.app_actor()) THEN
    RAISE EXCEPTION 'mail attachment: not your mail' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.mail_message_attachments (user_id, message_id, filename, mime_type, size_bytes, storage_key)
  VALUES (public.app_actor(), p_message_id, left(p_filename, 300), left(coalesce(p_mime, 'application/octet-stream'), 120), p_size, p_storage_key)
  ON CONFLICT (message_id, storage_key) DO UPDATE SET filename = EXCLUDED.filename RETURNING id INTO mid;
  UPDATE public.mail_messages SET has_attachments = true WHERE id = p_message_id;
  RETURN mid;
END $$;

CREATE OR REPLACE FUNCTION mail_shared_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(rows) ORDER BY rows.name), '[]'::jsonb) FROM (
    SELECT i.id, i.name, i.address,
      (SELECT coalesce(jsonb_agg(m.user_id), '[]'::jsonb) FROM public.mail_shared_members m WHERE m.inbox_id = i.id) AS members,
      (SELECT count(*)::int FROM public.mail_shared_items t WHERE t.inbox_id = i.id AND t.state = 'open') AS open_count
    FROM public.mail_shared_inboxes i
    WHERE public.app_actor_is_system_admin() OR EXISTS (SELECT 1 FROM public.mail_shared_members m2 WHERE m2.inbox_id = i.id AND m2.user_id = public.app_actor())) rows);
END $$;

CREATE OR REPLACE FUNCTION admin_mail_shared_save(p_id uuid, p_name text, p_address text, p_members jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE iid uuid; errs jsonb := '[]'::jsonb; u jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'mail shared inbox: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_name IS NULL OR char_length(btrim(p_name)) < 2 OR char_length(p_name) > 120 THEN errs := errs || public.reg_err_item('/name', 'invalid', 'A name of 2 to 120 characters.'); END IF;
  IF p_address IS NULL OR position('@' IN coalesce(p_address, '')) < 2 OR char_length(p_address) > 254 THEN errs := errs || public.reg_err_item('/address', 'invalid', 'A mail address.'); END IF;
  IF jsonb_typeof(p_members) IS DISTINCT FROM 'array' THEN errs := errs || public.reg_err_item('/members', 'invalid', 'A list of user ids.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.mail_shared_inboxes (name, address, created_by) VALUES (btrim(p_name), lower(btrim(p_address)), public.app_actor()) RETURNING id INTO iid;
  ELSE
    UPDATE public.mail_shared_inboxes SET name = btrim(p_name), address = lower(btrim(p_address)) WHERE id = p_id RETURNING id INTO iid;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    DELETE FROM public.mail_shared_members WHERE inbox_id = iid;
  END IF;
  FOR u IN SELECT * FROM jsonb_array_elements(p_members) LOOP
    IF jsonb_typeof(u) = 'string' AND (u #>> '{}') ~ '^[0-9a-fA-F-]{36}$' AND EXISTS (SELECT 1 FROM public.users WHERE id = (u #>> '{}')::uuid) THEN
      INSERT INTO public.mail_shared_members (inbox_id, user_id) VALUES (iid, (u #>> '{}')::uuid) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
  PERFORM public.log_audit_write('mail_shared_save', 'mail_shared_inbox', iid::text, NULL, jsonb_build_object('name', p_name, 'address', p_address, 'members', p_members), btrim(p_reason));
  RETURN public.mail_shared_json();
END $$;

CREATE OR REPLACE FUNCTION mail_shared_items_json(p_inbox_id uuid, p_state text, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb) FROM (
    SELECT t.id, t.subject, t.from_address, t.body_text, t.received_at, t.state, t.claimed_by, t.claimed_at, t.note
    FROM public.mail_shared_items t
    WHERE t.inbox_id = p_inbox_id AND (p_state IS NULL OR t.state = p_state)
      AND (public.app_actor_is_system_admin() OR EXISTS (SELECT 1 FROM public.mail_shared_members m WHERE m.inbox_id = t.inbox_id AND m.user_id = public.app_actor()))
    ORDER BY t.received_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) rows);
END $$;

CREATE OR REPLACE FUNCTION mail_shared_post(p_inbox_id uuid, p_subject text, p_from text, p_body text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE iid uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mail_shared_inboxes WHERE id = p_inbox_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.mail_shared_items (inbox_id, subject, from_address, body_text) VALUES (p_inbox_id, left(coalesce(p_subject, ''), 500), left(coalesce(p_from, ''), 500), coalesce(p_body, '')) RETURNING id INTO iid;
  RETURN iid;
END $$;

CREATE OR REPLACE FUNCTION mail_shared_claim(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.mail_shared_items t SET state = 'claimed', claimed_by = public.app_actor(), claimed_at = now()
  WHERE t.id = p_id AND t.state = 'open'
    AND (public.app_actor_is_system_admin() OR EXISTS (SELECT 1 FROM public.mail_shared_members m WHERE m.inbox_id = t.inbox_id AND m.user_id = public.app_actor()));
  IF NOT FOUND THEN PERFORM public.wf_err('precondition_failed'); END IF;
END $$;

CREATE OR REPLACE FUNCTION mail_shared_done(p_id uuid, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.mail_shared_items t SET state = 'done', done_by = public.app_actor(), done_at = now(), note = left(coalesce(p_note, ''), 1000)
  WHERE t.id = p_id AND t.state IN ('open', 'claimed')
    AND (public.app_actor_is_system_admin() OR t.claimed_by = public.app_actor() OR EXISTS (SELECT 1 FROM public.mail_shared_members m WHERE m.inbox_id = t.inbox_id AND m.user_id = public.app_actor()));
  IF NOT FOUND THEN PERFORM public.wf_err('precondition_failed'); END IF;
END $$;

CREATE OR REPLACE FUNCTION mail_send_guard(p_to text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.mail_module_enabled() THEN PERFORM public.wf_err('mail_off'); END IF;
  IF NOT public.app_can('mail.self', 'view') THEN RAISE EXCEPTION 'mail: the Mail section is not granted to your role' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.mail_policy_check('mailbox.send', p_to, false);
END $$;

-- 4. grants: the door convention, nothing wider
GRANT SELECT ON mail_accounts, mail_messages, mail_message_attachments, mail_sync_log, mail_shared_inboxes, mail_shared_members, mail_shared_items TO pmis_app;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_module_enabled()', 'mail_module_json()', 'admin_set_mail_module(boolean,text,integer)', 'mail_my_account()',
    'mail_account_save(text,text,text,jsonb)', 'mail_account_off()', 'mail_secret_put(uuid,text)', 'mail_secret_take(uuid)',
    'mail_messages_json(text,timestamptz,integer)', 'mail_message_one(uuid)', 'mail_message_mark(uuid,boolean)',
    'mail_sync_write(uuid,text,text,text,jsonb,text,text)', 'mail_sync_log_json(integer)', 'mail_attachment_bind(uuid,text,text,bigint,text)',
    'mail_shared_json()', 'admin_mail_shared_save(uuid,text,text,jsonb,text)', 'mail_shared_items_json(uuid,text,integer)',
    'mail_shared_post(uuid,text,text,text)', 'mail_shared_claim(uuid)', 'mail_shared_done(uuid,text)', 'mail_send_guard(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mail_module_json(), mail_my_account(), mail_account_save(text,text,text,jsonb), mail_account_off(),
      mail_secret_put(uuid,text), mail_secret_take(uuid), mail_messages_json(text,timestamptz,integer), mail_message_one(uuid),
      mail_message_mark(uuid,boolean), mail_sync_write(uuid,text,text,text,jsonb,text,text), mail_sync_log_json(integer),
      mail_attachment_bind(uuid,text,text,bigint,text), mail_shared_json(), admin_mail_shared_save(uuid,text,text,jsonb,text),
      mail_shared_items_json(uuid,text,integer), mail_shared_post(uuid,text,text,text), mail_shared_claim(uuid), mail_shared_done(uuid,text),
      admin_set_mail_module(boolean,text,integer) TO pmis_app;
  END IF;
END $$;

-- 5. data reset: the eight tables are kept (a reset of operational data does not touch mail), patched in place like 1629
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''mail_accounts''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''mail_accounts'', ''mail_account_secrets'', ''mail_messages'', ''mail_message_attachments'', ''mail_sync_log'', ''mail_shared_inboxes'', ''mail_shared_members'', ''mail_shared_items''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.mail_accounts, public.mail_account_secrets, public.mail_messages, public.mail_message_attachments, public.mail_sync_log,
  public.mail_shared_inboxes, public.mail_shared_members, public.mail_shared_items TO pmis_reset_owner;

-- The side-menu catalogue gains the mail screen (default heading work, after the inbox), so a saved layout that holds it is valid. Idempotent.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('mail', 'work', 4, '2200')
ON CONFLICT (key) DO NOTHING;
