-- 4267: Email-in (FT-15, contract 0.15.4267): creating register records by email.
--
-- WHAT. A per-register inbound address: forwarding (or relaying) an email to it creates a register record with the subject as the title,
-- the sender and the body stored on the record, and the attachments stored through the same object-storage pipeline as an upload
-- (sniff + ClamAV scan + encryption; storage.service `put`). Mail is outbound-only today (mail.port `send` only); this is the inbound side.
-- HOW. The mail relay (or a Gmail push) POSTs the parsed mail as JSON to POST /mail/inbound/:localPart with the per-address token in the
-- `X-Inbound-Token` header. Only the SHA-256 of the token (a random 192-bit secret) is stored, as token_hash; a
-- received token is hashed and compared, and the token is shown once, at creation or rotation (a rotation issues a new one). The address is disabled by default
-- until a System Admin enables it.
-- SAFETY. (1) Sender allow-listing: an address with an allow-list accepts only those senders; an address without one accepts only the
-- address of an active user of the system, so a stranger cannot file records. (2) Dedupe: a Message-ID already seen for the address is
-- answered `duplicate` and creates nothing twice. (3) The record is created as the address owner, through the normal register write
-- path (reg_save_record), so every grant, rule and audit of that register applies; a mail that fails validation creates no record.
-- (4) Attachments are capped (10 files, 10 MB each, 25 MB total) and a file the scanner refuses fails the whole mail before any
-- record is created. (5) Attachment files are stored in object storage and listed on the message; attaching them into a document slot
-- of the created record is a named follow-up, not this migration.
-- Additive: three tables, seven functions, no change to any existing table or function, no permission key, no role.

CREATE TABLE IF NOT EXISTS public.mail_inbound_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key text NOT NULL REFERENCES public.register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  local_part text NOT NULL UNIQUE CHECK (local_part ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  title_column text NOT NULL,
  body_column text NOT NULL,
  site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  allowed_senders text[] NOT NULL DEFAULT '{}'::text[],
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  enabled boolean NOT NULL DEFAULT false,
  owner_id uuid NOT NULL REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.mail_inbound_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  address_id uuid NOT NULL REFERENCES public.mail_inbound_addresses (id) ON DELETE CASCADE,
  message_id text NOT NULL,
  from_address text NOT NULL,
  subject text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'created', 'failed', 'rejected', 'duplicate')),
  record_id uuid,
  record_key text,
  error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (address_id, message_id)
);

CREATE TABLE IF NOT EXISTS public.mail_inbound_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.mail_inbound_messages (id) ON DELETE CASCADE,
  filename text NOT NULL,
  content_type text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS mail_inbound_messages_address_idx ON public.mail_inbound_messages (address_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mail_inbound_attachments_message_idx ON public.mail_inbound_attachments (message_id);

REVOKE ALL ON public.mail_inbound_addresses, public.mail_inbound_messages, public.mail_inbound_attachments FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mail_inbound_addresses, public.mail_inbound_messages, public.mail_inbound_attachments TO sham_definer;

-- The addresses a System Admin manages (the token is never returned: the API holds it only at creation or rotation).
CREATE OR REPLACE FUNCTION mail_inbound_addresses_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Review audit batch 6: the door checks its caller itself (a System Admin with admin.settings), not only the API route.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'register_key', a.register_key, 'local_part', a.local_part, 'title_column', a.title_column, 'body_column', a.body_column,
      'site_id', a.site_id, 'allowed_senders', a.allowed_senders, 'enabled', a.enabled, 'owner_id', a.owner_id,
      'created_at', a.created_at, 'updated_at', a.updated_at)
      ORDER BY a.local_part) FROM public.mail_inbound_addresses a), '[]'::jsonb));
END $$;

-- The address row the receive endpoint works with. The caller (the public API door) passes the SHA-256 of the presented token; the row comes back only when it
-- matches, and the stored hash is never returned (SEC-PL-3433 audit: sham_app could read every address's token_hash through this door).
CREATE OR REPLACE FUNCTION mail_inbound_lookup(p_local_part text, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.mail_inbound_addresses%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO a FROM public.mail_inbound_addresses WHERE lower(local_part) = lower(btrim(coalesce(p_local_part, '')));
  IF a.id IS NULL OR a.token_hash IS DISTINCT FROM p_token_hash THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', a.id, 'register_key', a.register_key, 'local_part', a.local_part, 'title_column', a.title_column,
    'body_column', a.body_column, 'site_id', a.site_id, 'allowed_senders', a.allowed_senders,
    'enabled', a.enabled, 'owner_id', a.owner_id);
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_address_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); k text; aid uuid; old public.mail_inbound_addresses%ROWTYPE; nw public.mail_inbound_addresses%ROWTYPE; s text;
  en boolean; als text[]; sid uuid; sec text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_item ->> 'reason', ''));
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_item) LOOP
    IF k NOT IN ('id', 'register_key', 'local_part', 'title_column', 'body_column', 'site_id', 'allowed_senders', 'token_hash', 'enabled', 'reason') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/' || left(k, 40), 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = p_item ->> 'register_key') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/register_key', 'invalid', 'An existing register.')));
  END IF;
  IF (p_item ->> 'local_part') !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/local_part', 'invalid', 'Lower-case letters, digits, dot, underscore or dash, at most 64 characters.')));
  END IF;
  IF jsonb_typeof(p_item -> 'allowed_senders') = 'array' THEN
    FOR k IN SELECT jsonb_array_elements_text(p_item -> 'allowed_senders') LOOP
      IF NOT public.mail_address_ok(lower(k)) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allowed_senders', 'invalid', 'A valid email address.')));
      END IF;
    END LOOP;
  END IF;
  IF p_item ->> 'title_column' IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_item ->> 'register_key' AND f.code = p_item ->> 'title_column') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title_column', 'invalid', 'A column of this register.')));
  END IF;
  IF p_item ->> 'body_column' IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_item ->> 'register_key' AND f.code = p_item ->> 'body_column') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/body_column', 'invalid', 'A column of this register.')));
  END IF;
  IF p_item ->> 'site_id' IS NOT NULL AND (p_item ->> 'site_id') !~ '^[0-9a-fA-F-]{36}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'invalid', 'An existing site.')));
  END IF;
  IF p_item ->> 'site_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = (p_item ->> 'site_id')::uuid) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'invalid', 'An existing site.')));
  END IF;
  IF p_item ->> 'id' IS NOT NULL THEN
    IF (p_item ->> 'id') !~ '^[0-9a-fA-F-]{36}$' THEN PERFORM public.wf_err('not_found'); END IF;
    aid := (p_item ->> 'id')::uuid;
    SELECT * INTO old FROM public.mail_inbound_addresses a WHERE a.id = aid FOR UPDATE;
    IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    aid := gen_random_uuid();
  END IF;
  -- An edit that omits a key keeps the stored value; only an insert requires a token.
  en := CASE WHEN p_item ? 'enabled' THEN coalesce((p_item ->> 'enabled')::boolean, false) WHEN old.id IS NOT NULL THEN old.enabled ELSE false END;
  als := CASE WHEN jsonb_typeof(p_item -> 'allowed_senders') = 'array' THEN ARRAY(SELECT lower(x) FROM jsonb_array_elements_text(p_item -> 'allowed_senders') x)
    ELSE coalesce(old.allowed_senders, '{}'::text[]) END;
  sid := CASE WHEN p_item ? 'site_id' THEN (p_item ->> 'site_id')::uuid ELSE old.site_id END;
  sec := CASE WHEN p_item ? 'token_hash' AND btrim(coalesce(p_item ->> 'token_hash', '')) <> '' THEN p_item ->> 'token_hash'
    WHEN old.id IS NOT NULL THEN old.token_hash ELSE NULL END;
  IF sec IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/token_hash', 'required', 'The token hash is required.')));
  END IF;
  INSERT INTO public.mail_inbound_addresses (id, register_key, local_part, title_column, body_column, site_id, allowed_senders, token_hash, enabled, owner_id)
  VALUES (aid, p_item ->> 'register_key', lower(p_item ->> 'local_part'), p_item ->> 'title_column', p_item ->> 'body_column',
    sid, als, sec, en, coalesce(old.owner_id, me))
  ON CONFLICT (id) DO UPDATE SET register_key = EXCLUDED.register_key, local_part = EXCLUDED.local_part, title_column = EXCLUDED.title_column,
    body_column = EXCLUDED.body_column, site_id = EXCLUDED.site_id, allowed_senders = EXCLUDED.allowed_senders, token_hash = EXCLUDED.token_hash,
    enabled = EXCLUDED.enabled, updated_at = clock_timestamp()
  RETURNING * INTO nw;
  PERFORM public.log_audit_write('mail_inbound_address_save', 'mail_inbound_address', aid::text,
    CASE WHEN old.id IS NULL THEN NULL ELSE jsonb_build_object('register_key', old.register_key, 'local_part', old.local_part, 'enabled', old.enabled) END,
    jsonb_build_object('register_key', nw.register_key, 'local_part', nw.local_part, 'enabled', nw.enabled), NULL);
  RETURN jsonb_build_object('id', nw.id, 'register_key', nw.register_key, 'local_part', nw.local_part, 'title_column', nw.title_column,
    'body_column', nw.body_column, 'site_id', nw.site_id, 'allowed_senders', nw.allowed_senders, 'enabled', nw.enabled, 'owner_id', nw.owner_id);
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_address_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.mail_inbound_addresses%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_reason, ''));
  SELECT * INTO old FROM public.mail_inbound_addresses WHERE id = p_id FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.mail_inbound_addresses WHERE id = p_id;
  PERFORM public.log_audit_write('mail_inbound_address_delete', 'mail_inbound_address', p_id::text,
    jsonb_build_object('register_key', old.register_key, 'local_part', old.local_part), NULL, NULL);
  RETURN public.mail_inbound_addresses_json();
END $$;

-- Claims a mail for an address: the same Message-ID twice is a duplicate and creates nothing again. Returns the message row id and whether it is a duplicate.
CREATE OR REPLACE FUNCTION mail_inbound_claim(p_address_id uuid, p_message_id text, p_from text, p_subject text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.mail_inbound_messages%ROWTYPE;
BEGIN
  PERFORM public.arc19_caller_check('mail_inbound_claim');
  -- Review audit batch 6: a pre-auth door of the public receive flow. It opens only inside the signed mail_inbound job context (app_begin; sham_app cannot forge it), which the API starts after the token check.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_inbound' THEN RAISE EXCEPTION 'mail inbound context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Only a mail for an address that exists and is switched on can be claimed (the door has no signed-in caller; the API has checked the token).
  IF NOT EXISTS (SELECT 1 FROM public.mail_inbound_addresses a WHERE a.id = p_address_id AND a.enabled) THEN
    RAISE EXCEPTION 'mail inbound address is not enabled' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.mail_inbound_messages WHERE address_id = p_address_id AND message_id = p_message_id;
  IF m.id IS NOT NULL THEN RETURN jsonb_build_object('id', m.id, 'duplicate', true, 'status', m.status); END IF;
  INSERT INTO public.mail_inbound_messages (address_id, message_id, from_address, subject)
  VALUES (p_address_id, p_message_id, lower(btrim(p_from)), left(coalesce(p_subject, ''), 500)) RETURNING * INTO m;
  RETURN jsonb_build_object('id', m.id, 'duplicate', false, 'status', m.status);
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_mark(p_id uuid, p_status text, p_record_id uuid, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.arc19_caller_check('mail_inbound_mark');
  -- Review audit batch 6: a pre-auth door of the public receive flow. It opens only inside the signed mail_inbound job context (app_begin; sham_app cannot forge it), which the API starts after the token check.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_inbound' THEN RAISE EXCEPTION 'mail inbound context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('created', 'failed', 'rejected', 'duplicate') THEN RAISE EXCEPTION 'unknown mail inbound status' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.mail_inbound_messages SET status = p_status, record_id = p_record_id,
    record_key = CASE WHEN p_record_id IS NULL THEN NULL ELSE (SELECT register_key FROM public.mail_inbound_addresses a WHERE a.id = address_id) END,
    error = left(p_error, 500) WHERE id = p_id AND status = 'received';
  -- A mail is decided once: only a mail still 'received' can be marked, so the received evidence cannot be rewritten through this door.
  IF NOT FOUND THEN RAISE EXCEPTION 'mail inbound message is not pending' USING ERRCODE = 'check_violation'; END IF;
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_attachment_add(p_message_id uuid, p_filename text, p_content_type text, p_size bigint, p_sha256 text, p_storage_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE id uuid;
BEGIN
  PERFORM public.arc19_caller_check('mail_inbound_attachment_add');
  -- Review audit batch 6: a pre-auth door of the public receive flow. It opens only inside the signed mail_inbound job context (app_begin; sham_app cannot forge it), which the API starts after the token check.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_inbound' THEN RAISE EXCEPTION 'mail inbound context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mail_inbound_messages m WHERE m.id = p_message_id AND m.status = 'received') THEN
    RAISE EXCEPTION 'mail inbound message is not pending' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.mail_inbound_attachments (message_id, filename, content_type, size_bytes, sha256, storage_key)
  VALUES (p_message_id, left(p_filename, 255), left(coalesce(p_content_type, 'application/octet-stream'), 127), p_size, p_sha256, p_storage_key)
  RETURNING mail_inbound_attachments.id INTO id;
  RETURN id;
END $$;

-- The recent mails of one address, newest first, with their attachments (a System Admin view; the API checks the admin right).
CREATE OR REPLACE FUNCTION mail_inbound_messages_json(p_address_id uuid, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Review audit batch 6: the door checks its caller itself (a System Admin with admin.settings), not only the API route.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', m.id, 'message_id', m.message_id, 'from_address', m.from_address, 'subject', m.subject, 'status', m.status,
      'record_id', m.record_id, 'record_key', m.record_key, 'error', m.error, 'created_at', m.created_at,
      'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'filename', a.filename, 'content_type', a.content_type,
        'size_bytes', a.size_bytes, 'sha256', a.sha256) ORDER BY a.created_at) FROM public.mail_inbound_attachments a WHERE a.message_id = m.id), '[]'::jsonb))
      ORDER BY m.created_at DESC) FROM public.mail_inbound_messages m WHERE m.address_id = p_address_id LIMIT greatest(1, least(coalesce(p_limit, 50), 200))), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_inbound_addresses_json()', 'mail_inbound_lookup(text,text)', 'mail_inbound_address_save(jsonb)',
    'mail_inbound_address_delete(uuid,text)', 'mail_inbound_claim(uuid,text,text,text)', 'mail_inbound_mark(uuid,text,uuid,text)',
    'mail_inbound_attachment_add(uuid,text,text,bigint,text,text)', 'mail_inbound_messages_json(uuid,int)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION mail_inbound_addresses_json(), mail_inbound_lookup(text, text), mail_inbound_address_save(jsonb),
      mail_inbound_address_delete(uuid, text), mail_inbound_claim(uuid, text, text, text), mail_inbound_mark(uuid, text, uuid, text),
      mail_inbound_attachment_add(uuid, text, text, bigint, text, text), mail_inbound_messages_json(uuid, int) TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): the addresses are configuration (KEEP) and the received mail with its files is
-- append-only evidence with the logs (KEEP). data_reset_plan() is patched in place, once for each anchor, and raises when the anchor is gone.
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021239_mail_inbound).
SELECT public.cat_reset_table_upsert('mail_inbound_addresses', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021239_mail_inbound)');
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021239_mail_inbound).
SELECT public.cat_reset_table_upsert('mail_inbound_messages', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021239_mail_inbound)');
SELECT public.cat_reset_table_upsert('mail_inbound_attachments', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021239_mail_inbound)');
GRANT SELECT, UPDATE ON public.mail_inbound_addresses, public.mail_inbound_messages, public.mail_inbound_attachments TO sham_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mail_inbound_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4267, 'tables', jsonb_build_array('mail_inbound_addresses', 'mail_inbound_messages', 'mail_inbound_attachments')),
        'Email-in: per-register inbound addresses create register records from mail (migration 4267, contract 0.15.4267).');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021239_mail_inbound); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.mail_inbound_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_inbound_addresses FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.mail_inbound_addresses FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.mail_inbound_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_inbound_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.mail_inbound_messages FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.mail_inbound_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_inbound_attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.mail_inbound_attachments FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
