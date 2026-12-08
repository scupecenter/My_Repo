-- 8083: Email-in carry-over from the review-draft design (PR 838, N-064), on the per-register addresses of 4267 (FT-15).
--
-- WHAT. Three options per address, all OFF by default, so an address behaves exactly as in 4267 until an administrator turns one on:
--   (1) require_auth: (also forced on in the API for any address without a sender list, SEC-PL-3443 audit) the mail is accepted only when the relay reports SPF pass and DKIM pass for it (the relay sends the two results; a mail
--       without them is refused as rejected, with the reason). Refused mail creates nothing.
--   (2) review_drafts: an accepted mail waits as a review draft (pending) instead of creating the record. An administrator discards it or
--       converts it (the server creates the record as the address owner through the normal register write path, or the reviewer names a record
--       already created); converted and discarded are final. Every review has a note and an audit row.
--   (3) A whole-domain sender entry (@example.com) next to full addresses in allowed_senders.
-- The token stays SHA-256 only (token_hash, 4267): nothing here reads, stores or returns a token.
-- Additive: two columns on mail_inbound_addresses, spf/dkim and the 'draft' status on mail_inbound_messages, one table, four functions; the
-- save/lookup/list functions of 4267 are redefined with the new keys (nothing removed).

ALTER TABLE public.mail_inbound_addresses ADD COLUMN IF NOT EXISTS require_auth boolean NOT NULL DEFAULT false;
ALTER TABLE public.mail_inbound_addresses ADD COLUMN IF NOT EXISTS review_drafts boolean NOT NULL DEFAULT false;
ALTER TABLE public.mail_inbound_messages ADD COLUMN IF NOT EXISTS spf text CHECK (spf IS NULL OR char_length(spf) <= 20);
ALTER TABLE public.mail_inbound_messages ADD COLUMN IF NOT EXISTS dkim text CHECK (dkim IS NULL OR char_length(dkim) <= 20);
ALTER TABLE public.mail_inbound_messages DROP CONSTRAINT IF EXISTS mail_inbound_messages_status_check;
ALTER TABLE public.mail_inbound_messages ADD CONSTRAINT mail_inbound_messages_status_check
  CHECK (status IN ('received', 'created', 'failed', 'rejected', 'duplicate', 'draft'));

CREATE TABLE IF NOT EXISTS public.mail_inbound_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_row_id uuid NOT NULL UNIQUE REFERENCES public.mail_inbound_messages (id) ON DELETE CASCADE,
  address_id uuid NOT NULL REFERENCES public.mail_inbound_addresses (id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'converted', 'discarded')),
  record_id uuid,
  note text,
  converting_at timestamptz,
  reviewed_by uuid REFERENCES public.users (id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS mail_inbound_drafts_status_idx ON public.mail_inbound_drafts (status, created_at DESC);
REVOKE ALL ON public.mail_inbound_drafts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mail_inbound_drafts TO pmis_definer;

CREATE OR REPLACE FUNCTION mail_inbound_address_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); k text; aid uuid; old public.mail_inbound_addresses%ROWTYPE; nw public.mail_inbound_addresses%ROWTYPE; s text;
  en boolean; als text[]; sid uuid; sec text; ra boolean; rd boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_item ->> 'reason', ''));
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_item) LOOP
    IF k NOT IN ('id', 'register_key', 'local_part', 'title_column', 'body_column', 'site_id', 'allowed_senders', 'token_hash', 'enabled', 'require_auth', 'review_drafts', 'reason') THEN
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
      IF NOT (public.mail_address_ok(lower(k)) OR lower(k) ~ '^@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allowed_senders', 'invalid', 'A valid email address, or a whole domain written @example.com.')));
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
  ra := CASE WHEN p_item ? 'require_auth' THEN coalesce((p_item ->> 'require_auth')::boolean, false) WHEN old.id IS NOT NULL THEN old.require_auth ELSE false END;
  rd := CASE WHEN p_item ? 'review_drafts' THEN coalesce((p_item ->> 'review_drafts')::boolean, false) WHEN old.id IS NOT NULL THEN old.review_drafts ELSE false END;
  sid := CASE WHEN p_item ? 'site_id' THEN (p_item ->> 'site_id')::uuid ELSE old.site_id END;
  sec := CASE WHEN p_item ? 'token_hash' AND btrim(coalesce(p_item ->> 'token_hash', '')) <> '' THEN p_item ->> 'token_hash'
    WHEN old.id IS NOT NULL THEN old.token_hash ELSE NULL END;
  IF sec IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/token_hash', 'required', 'The token hash is required.')));
  END IF;
  INSERT INTO public.mail_inbound_addresses (id, register_key, local_part, title_column, body_column, site_id, allowed_senders, token_hash, enabled, require_auth, review_drafts, owner_id)
  VALUES (aid, p_item ->> 'register_key', lower(p_item ->> 'local_part'), p_item ->> 'title_column', p_item ->> 'body_column',
    sid, als, sec, en, ra, rd, coalesce(old.owner_id, me))
  ON CONFLICT (id) DO UPDATE SET register_key = EXCLUDED.register_key, local_part = EXCLUDED.local_part, title_column = EXCLUDED.title_column,
    body_column = EXCLUDED.body_column, site_id = EXCLUDED.site_id, allowed_senders = EXCLUDED.allowed_senders, token_hash = EXCLUDED.token_hash,
    enabled = EXCLUDED.enabled, require_auth = EXCLUDED.require_auth, review_drafts = EXCLUDED.review_drafts, updated_at = clock_timestamp()
  RETURNING * INTO nw;
  PERFORM public.log_audit_write('mail_inbound_address_save', 'mail_inbound_address', aid::text,
    CASE WHEN old.id IS NULL THEN NULL ELSE jsonb_build_object('register_key', old.register_key, 'local_part', old.local_part, 'enabled', old.enabled, 'require_auth', old.require_auth, 'review_drafts', old.review_drafts) END,
    jsonb_build_object('register_key', nw.register_key, 'local_part', nw.local_part, 'enabled', nw.enabled, 'require_auth', nw.require_auth, 'review_drafts', nw.review_drafts), NULL);
  RETURN jsonb_build_object('id', nw.id, 'register_key', nw.register_key, 'local_part', nw.local_part, 'title_column', nw.title_column,
    'body_column', nw.body_column, 'site_id', nw.site_id, 'allowed_senders', nw.allowed_senders, 'enabled', nw.enabled, 'require_auth', nw.require_auth, 'review_drafts', nw.review_drafts, 'owner_id', nw.owner_id);
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_addresses_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Review audit batch 6: the door checks its caller itself (a System Admin with admin.settings), not only the API route.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'register_key', a.register_key, 'local_part', a.local_part, 'title_column', a.title_column, 'body_column', a.body_column,
      'site_id', a.site_id, 'allowed_senders', a.allowed_senders, 'enabled', a.enabled, 'require_auth', a.require_auth, 'review_drafts', a.review_drafts, 'owner_id', a.owner_id,
      'created_at', a.created_at, 'updated_at', a.updated_at)
      ORDER BY a.local_part) FROM public.mail_inbound_addresses a), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_lookup(p_local_part text, p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.mail_inbound_addresses%ROWTYPE;
BEGIN
  -- As 4267: the caller passes the SHA-256 of the presented token; the row is returned only on a match and the stored hash never leaves.
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT * INTO a FROM public.mail_inbound_addresses WHERE lower(local_part) = lower(btrim(coalesce(p_local_part, '')));
  IF a.id IS NULL OR a.token_hash IS DISTINCT FROM p_token_hash THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', a.id, 'register_key', a.register_key, 'local_part', a.local_part, 'title_column', a.title_column,
    'body_column', a.body_column, 'site_id', a.site_id, 'allowed_senders', a.allowed_senders,
    'enabled', a.enabled, 'require_auth', a.require_auth, 'review_drafts', a.review_drafts, 'owner_id', a.owner_id);
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_messages_json(p_address_id uuid, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Review audit batch 6: the door checks its caller itself (a System Admin with admin.settings), not only the API route.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', m.id, 'message_id', m.message_id, 'from_address', m.from_address, 'subject', m.subject, 'status', m.status,
      'spf', m.spf, 'dkim', m.dkim, 'record_id', m.record_id, 'record_key', m.record_key, 'error', m.error, 'created_at', m.created_at,
      'attachments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'filename', a.filename, 'content_type', a.content_type,
        'size_bytes', a.size_bytes, 'sha256', a.sha256) ORDER BY a.created_at) FROM public.mail_inbound_attachments a WHERE a.message_id = m.id), '[]'::jsonb))
      ORDER BY m.created_at DESC) FROM public.mail_inbound_messages m WHERE m.address_id = p_address_id LIMIT greatest(1, least(coalesce(p_limit, 50), 200))), '[]'::jsonb));
END $$;

-- Records the sender-authentication results the relay reported, on the claimed message row.
CREATE OR REPLACE FUNCTION mail_inbound_set_auth(p_id uuid, p_spf text, p_dkim text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Review audit batch 6: a pre-auth door of the public receive flow. It opens only inside the signed mail_inbound job context (app_begin; pmis_app cannot forge it), which the API starts after the token check.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_inbound' THEN RAISE EXCEPTION 'mail inbound context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.mail_inbound_messages SET spf = left(lower(btrim(p_spf)), 20), dkim = left(lower(btrim(p_dkim)), 20) WHERE id = p_id AND status = 'received';
  IF NOT FOUND THEN RAISE EXCEPTION 'mail inbound message is not pending' USING ERRCODE = 'check_violation'; END IF;
END $$;

-- Holds an accepted mail as a pending review draft (the message row turns 'draft').
CREATE OR REPLACE FUNCTION mail_inbound_draft_add(p_message_id uuid, p_body text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE did uuid; aid uuid;
BEGIN
  -- Review audit batch 6: a pre-auth door of the public receive flow. It opens only inside the signed mail_inbound job context (app_begin; pmis_app cannot forge it), which the API starts after the token check.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'mail_inbound' THEN RAISE EXCEPTION 'mail inbound context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT address_id INTO aid FROM public.mail_inbound_messages WHERE id = p_message_id AND status = 'received';
  IF aid IS NULL THEN RAISE EXCEPTION 'unknown inbound mail' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.mail_inbound_drafts (message_row_id, address_id, body) VALUES (p_message_id, aid, left(coalesce(p_body, ''), 20000)) RETURNING id INTO did;
  UPDATE public.mail_inbound_messages SET status = 'draft', error = NULL WHERE id = p_message_id;
  RETURN did;
END $$;

-- The review drafts (System Admin): newest first, optionally one status. The mail row gives from, subject and the SPF/DKIM results.
CREATE OR REPLACE FUNCTION mail_inbound_drafts_json(p_status text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF p_status IS NOT NULL AND p_status NOT IN ('pending', 'converted', 'discarded') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'pending, converted or discarded.')));
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(x ORDER BY x_created DESC) FROM (
    SELECT jsonb_build_object('id', d.id, 'address_id', d.address_id, 'local_part', a.local_part, 'register_key', a.register_key,
      'message_id', m.message_id, 'from_address', m.from_address, 'subject', m.subject, 'body', d.body, 'spf', m.spf, 'dkim', m.dkim,
      'status', d.status, 'record_id', d.record_id, 'note', d.note, 'reviewed_at', d.reviewed_at, 'created_at', d.created_at) AS x, d.created_at AS x_created
    FROM public.mail_inbound_drafts d JOIN public.mail_inbound_messages m ON m.id = d.message_row_id JOIN public.mail_inbound_addresses a ON a.id = d.address_id
    WHERE p_status IS NULL OR d.status = p_status ORDER BY d.created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) q), '[]'::jsonb));
END $$;

-- One draft with its address (for the API to convert it). System Admin.
CREATE OR REPLACE FUNCTION mail_inbound_draft_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT jsonb_build_object('id', d.id, 'status', d.status, 'body', d.body, 'subject', m.subject, 'from_address', m.from_address,
      'record_id', d.record_id, 'converting_at', d.converting_at, 'message_row_id', m.id, 'address_id', a.id, 'register_key', a.register_key, 'title_column', a.title_column, 'body_column', a.body_column,
      'site_id', a.site_id, 'owner_id', a.owner_id) INTO r
    FROM public.mail_inbound_drafts d JOIN public.mail_inbound_messages m ON m.id = d.message_row_id JOIN public.mail_inbound_addresses a ON a.id = d.address_id
    WHERE d.id = p_id;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

-- Converting a draft makes a record, so two reviewers must not both do it. The conversion runs in the address owner's context: begin takes the draft row
-- (FOR UPDATE, held until that transaction ends together with the record it makes) and marks it as converting; a second converter waits for the lock, then
-- is refused. attach stores the made record on the draft in the same transaction. Only the owner of the address may call them.
CREATE OR REPLACE FUNCTION mail_inbound_draft_begin(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.mail_inbound_drafts%ROWTYPE; own uuid;
BEGIN
  SELECT * INTO d FROM public.mail_inbound_drafts WHERE id = p_id FOR UPDATE;
  IF d.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT a.owner_id INTO own FROM public.mail_inbound_addresses a WHERE a.id = d.address_id;
  IF public.app_actor() IS NULL OR public.app_actor() IS DISTINCT FROM own THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.status <> 'pending' OR d.converting_at IS NOT NULL THEN PERFORM public.wf_err('invalid_transition'); END IF;
  UPDATE public.mail_inbound_drafts SET converting_at = clock_timestamp() WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION mail_inbound_draft_attach(p_id uuid, p_record_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.mail_inbound_drafts%ROWTYPE; own uuid;
BEGIN
  SELECT * INTO d FROM public.mail_inbound_drafts WHERE id = p_id FOR UPDATE;
  IF d.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT a.owner_id INTO own FROM public.mail_inbound_addresses a WHERE a.id = d.address_id;
  IF public.app_actor() IS NULL OR public.app_actor() IS DISTINCT FROM own THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.status <> 'pending' OR d.converting_at IS NULL OR d.record_id IS NOT NULL THEN PERFORM public.wf_err('invalid_transition'); END IF;
  UPDATE public.mail_inbound_drafts SET record_id = p_record_id WHERE id = p_id;
END $$;

-- The review: discard or convert, once. A note of 3+ characters is required; audited.
CREATE OR REPLACE FUNCTION mail_inbound_draft_review(p_id uuid, p_action text, p_note text, p_record_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); d public.mail_inbound_drafts%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(coalesce(p_note, ''));
  IF p_action NOT IN ('converted', 'discarded') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action', 'invalid', 'converted or discarded.')));
  END IF;
  IF p_action = 'discarded' AND p_record_id IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/record_id', 'invalid', 'A discarded draft has no record.')));
  END IF;
  SELECT * INTO d FROM public.mail_inbound_drafts WHERE id = p_id FOR UPDATE;
  IF d.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF d.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition'); END IF;
  -- a conversion already made its record (draft_attach): that record is the one stored
  IF p_action = 'converted' AND p_record_id IS NULL THEN p_record_id := d.record_id; END IF;
  UPDATE public.mail_inbound_drafts SET status = p_action, record_id = p_record_id, note = left(btrim(p_note), 1000), reviewed_by = me, reviewed_at = clock_timestamp() WHERE id = p_id;
  UPDATE public.mail_inbound_messages SET status = CASE WHEN p_action = 'converted' THEN 'created' ELSE 'rejected' END, record_id = p_record_id,
    record_key = CASE WHEN p_record_id IS NULL THEN NULL ELSE (SELECT register_key FROM public.mail_inbound_addresses a WHERE a.id = d.address_id) END,
    error = CASE WHEN p_action = 'discarded' THEN 'Discarded in review.' ELSE NULL END WHERE id = d.message_row_id;
  PERFORM public.log_audit_write('mail_inbound_draft_review', 'mail_inbound_draft', p_id::text,
    jsonb_build_object('status', 'pending'), jsonb_build_object('status', p_action, 'record_id', p_record_id), p_note);
  RETURN jsonb_build_object('id', p_id, 'status', p_action, 'record_id', p_record_id);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_inbound_set_auth(uuid,text,text)', 'mail_inbound_draft_add(uuid,text)', 'mail_inbound_drafts_json(text,int)',
    'mail_inbound_draft_get(uuid)', 'mail_inbound_draft_begin(uuid)', 'mail_inbound_draft_attach(uuid,uuid)', 'mail_inbound_draft_review(uuid,text,text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mail_inbound_set_auth(uuid, text, text), mail_inbound_draft_add(uuid, text), mail_inbound_drafts_json(text, int),
      mail_inbound_draft_get(uuid), mail_inbound_draft_begin(uuid), mail_inbound_draft_attach(uuid, uuid),
      mail_inbound_draft_review(uuid, text, text, uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the drafts are received-mail evidence like the mail rows (KEEP).
DO $$
DECLARE def text; marker text := '''mail_inbound_messages'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('mail_inbound_drafts' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no mail_inbound_messages row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''mail_inbound_drafts'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.mail_inbound_drafts TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mail_inbound_review_applied', 'workflow', NULL,
        jsonb_build_object('migration', 8083, 'tables', jsonb_build_array('mail_inbound_drafts')),
        'Email-in: SPF/DKIM option, whole-domain senders and review drafts on the per-register addresses (migration 8083).');
