-- 0901_email_in: inbound mail staged as review drafts (Settings > Security > Email-in), disabled by default.
-- Mirror: db/sql/901_email_in.sql (kept identical to prisma/migrations/0901_email_in/migration.sql).
--
-- WHAT THIS ADDS. A mail gateway (the workspace's dedicated inbound address) POSTs each accepted message to the API; the
-- message lands in email_in_drafts as a review draft, never as a register record. A System Admin reviews the drafts in
-- Settings > Security > Email-in and either discards one or creates the issue through the ordinary new-record form (the
-- ordinary permission and triage path, 0019/0340) and marks the draft converted. The setting mail.email_in
-- ({enabled, token_hash, allowlist, require_auth_results}) is guarded and changes only through admin_set_email_in.
--
--   1. email_in_drafts: one row per accepted message (from/to/subject/body, the SPF and DKIM results the gateway saw,
--      status pending/converted/discarded). Direct INSERT/UPDATE/DELETE is blocked; rows change only through
--      email_in_receive and email_in_draft_review.
--   2. email_in_cfg(): the guarded setting with defaults (disabled, no token, empty allowlist, auth results required).
--   3. email_in_receive(...): the gateway door. No session (the caller is the gateway, authenticated by the shared
--      token). Checks, in order: enabled, token, sender allowlist (full address or @domain), SPF/DKIM pass (while
--      require_auth_results is on). A repeat Message-ID answers the existing draft (dedup). Each accepted message is
--      logged to the System Log (no body) because the audit log needs a signed-in actor and the gateway has none; the
--      drafts table itself is the complete receive trail.
--   4. email_in_settings_state() / admin_set_email_in(...): read and change the setting (System Admin, reason,
--      If-Match, change-only, audit email_in_settings_update). The token is write-only: the state answers only whether
--      one is set; sending no token keeps the one in force.
--   5. email_in_drafts(...): the drafts for review (System Admin).
--   6. email_in_draft_review(...): discard, or mark converted with the issue record id (System Admin, audited
--      email_in_draft_review).

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

CREATE TABLE email_in_drafts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  message_id   text,
  from_addr    text NOT NULL,
  to_addr      text NOT NULL,
  subject      text NOT NULL DEFAULT '',
  body_text    text NOT NULL DEFAULT '',
  spf          text,
  dkim         text,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'converted', 'discarded')),
  review_note  text,
  reviewed_by  uuid,
  reviewed_at  timestamptz,
  record_id    uuid
);
CREATE UNIQUE INDEX email_in_drafts_message_id ON email_in_drafts (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX email_in_drafts_pending ON email_in_drafts (received_at DESC) WHERE status = 'pending';

ALTER TABLE email_in_drafts ENABLE ROW LEVEL SECURITY;  -- no policy: reads and writes go through the definer doors (email_in_receive, email_in_draft_review, email_in_drafts); closed to every non-owner role

CREATE OR REPLACE FUNCTION email_in_drafts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'pmis_definer' THEN RETURN coalesce(NEW, OLD); END IF;
  RAISE EXCEPTION 'email_in_drafts changes go through email_in_receive and email_in_draft_review (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER email_in_drafts_guard BEFORE INSERT OR UPDATE OR DELETE ON email_in_drafts FOR EACH ROW EXECUTE FUNCTION email_in_drafts_guard();
CREATE TRIGGER email_in_drafts_no_truncate BEFORE TRUNCATE ON email_in_drafts FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();

INSERT INTO settings (key, value, description, updated_at)
VALUES ('mail.email_in', '{"enabled": false, "token_hash": "", "allowlist": [], "require_auth_results": true}'::jsonb,
        'N-064 (0901): the inbound-mail door (enabled, shared token, sender allowlist, SPF/DKIM required). Changed only through admin_set_email_in.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_email_in ON settings;
DROP TRIGGER IF EXISTS b_settings_email_in_update ON settings;
DROP TRIGGER IF EXISTS b_settings_email_in_delete ON settings;
CREATE TRIGGER b_settings_email_in BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'mail.email_in') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_email_in_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'mail.email_in' OR NEW.key = 'mail.email_in') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_email_in_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'mail.email_in') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION email_in_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; list text[];
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'mail.email_in';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(e))), ARRAY[]::text[]) INTO list
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(v -> 'allowlist') = 'array' THEN v -> 'allowlist' ELSE '[]'::jsonb END) e
  WHERE btrim(e) <> '';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'token_hash', coalesce(v ->> 'token_hash', ''),
    'allowlist', to_jsonb(list),
    'require_auth_results', coalesce((v ->> 'require_auth_results')::boolean, true));
END $$;

CREATE OR REPLACE FUNCTION email_in_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; cfg jsonb := public.email_in_cfg();
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reads the inbound-mail setting.'));
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'mail.email_in';
  RETURN jsonb_build_object(
    'enabled', cfg -> 'enabled',
    'has_token', btrim(cfg ->> 'token_hash') <> '',
    'allowlist', cfg -> 'allowlist',
    'require_auth_results', cfg -> 'require_auth_results',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('mail.email_in'),
    'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION admin_set_email_in(p_enabled boolean, p_token text, p_allowlist text[], p_require_auth_results boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before_cfg jsonb; list text[]; token_hash text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the inbound-mail setting.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_allowlist IS NULL THEN p_allowlist := ARRAY[]::text[]; END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_allowlist) e
             WHERE NOT (lower(btrim(e)) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR lower(btrim(e)) ~ '^@[^@\s]+\.[^@\s]+$')) THEN
    PERFORM public.wfe_err1('/allowlist', 'invalid', 'Each entry is a full address (name@example.com) or a domain (@example.com).');
  END IF;
  SELECT coalesce(array_agg(DISTINCT lower(btrim(e)) ORDER BY lower(btrim(e))), ARRAY[]::text[]) INTO list FROM unnest(p_allowlist) e WHERE btrim(e) <> '';
  INSERT INTO settings (key, value, description, updated_at)
  VALUES ('mail.email_in', '{"enabled": false, "token_hash": "", "allowlist": [], "require_auth_results": true}'::jsonb,
          'N-064 (0901): the inbound-mail door (enabled, shared token, sender allowlist, SPF/DKIM required). Changed only through admin_set_email_in.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'mail.email_in' FOR UPDATE;
  cur := public.email_in_settings_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before_cfg := public.email_in_cfg();
  -- token: NULL keeps the one in force; a value replaces it; an empty value clears it. Only the SHA-256 digest of the token is stored
  -- (the door only ever compares), so the clear token is never at rest. A new token is at least 16 characters; enabling needs one in force.
  IF p_token IS NOT NULL AND btrim(p_token) <> '' AND length(btrim(p_token)) < 16 THEN
    PERFORM public.wfe_err1('/token', 'invalid', 'The shared token needs at least 16 characters.');
  END IF;
  token_hash := CASE WHEN p_token IS NULL THEN coalesce(before_cfg ->> 'token_hash', '')
                     WHEN btrim(p_token) = '' THEN ''
                     ELSE encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex') END;
  IF coalesce(p_enabled, false) AND token_hash = '' THEN
    PERFORM public.wfe_err1('/token', 'invalid', 'Enabling inbound mail needs a shared token of at least 16 characters.');
  END IF;
  IF before_cfg = jsonb_build_object('enabled', coalesce(p_enabled, false), 'token_hash', token_hash, 'allowlist', to_jsonb(list), 'require_auth_results', coalesce(p_require_auth_results, true)) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the inbound-mail setting in force.'));
  END IF;
  UPDATE public.settings
     SET value = jsonb_build_object('enabled', coalesce(p_enabled, false), 'token_hash', token_hash, 'allowlist', to_jsonb(list), 'require_auth_results', coalesce(p_require_auth_results, true)),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'mail.email_in';
  PERFORM public.log_audit_write('email_in_settings_update', 'setting', 'mail.email_in',
    before_cfg - 'token_hash', public.email_in_cfg() - 'token_hash', btrim(p_reason));
  RETURN public.email_in_settings_state();
END $$;

CREATE OR REPLACE FUNCTION email_in_receive(p_token text, p_from text, p_to text, p_subject text, p_body text, p_spf text, p_dkim text, p_message_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: gateway door; caller authenticated by shared token, sender allowlist and SPF/DKIM below (no session exists)
DECLARE cfg jsonb := public.email_in_cfg(); sender text := lower(btrim(coalesce(p_from, ''))); nid uuid; dup boolean := false;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('email_in_disabled', jsonb_build_object('detail', 'Inbound mail is disabled.'));
  END IF;
  IF btrim(coalesce(p_token, '')) = '' OR sha256(convert_to(encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex'), 'UTF8')) <> sha256(convert_to(coalesce(cfg ->> 'token_hash', ''), 'UTF8')) THEN
    PERFORM public.wf_err('email_in_unauthorized', jsonb_build_object('detail', 'The token does not match.'));
  END IF;
  IF sender = '' OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg -> 'allowlist') a
       WHERE sender = a OR (a LIKE '@%' AND sender LIKE '%' || a)) THEN
    PERFORM public.wf_err('email_in_sender_blocked', jsonb_build_object('detail', 'The sender is not on the allowlist.'));
  END IF;
  IF (cfg ->> 'require_auth_results')::boolean
     AND NOT (lower(coalesce(p_spf, '')) = 'pass' AND lower(coalesce(p_dkim, '')) = 'pass') THEN
    PERFORM public.wf_err('email_in_auth_failed', jsonb_build_object('detail', 'SPF and DKIM must both pass.'));
  END IF;
  nid := (SELECT d.id FROM public.email_in_drafts d
          WHERE p_message_id IS NOT NULL AND btrim(p_message_id) <> '' AND d.message_id = left(btrim(p_message_id), 200));
  IF nid IS NOT NULL THEN dup := true; ELSE
    INSERT INTO public.email_in_drafts (message_id, from_addr, to_addr, subject, body_text, spf, dkim)
    VALUES (NULLIF(left(btrim(coalesce(p_message_id, '')), 200), ''),
            left(sender, 320), left(btrim(coalesce(p_to, '')), 320),
            left(btrim(coalesce(p_subject, '')), 300), left(coalesce(p_body, ''), 20000),
            NULLIF(left(lower(btrim(coalesce(p_spf, ''))), 40), ''), NULLIF(left(lower(btrim(coalesce(p_dkim, ''))), 40), ''))
    RETURNING id INTO nid;
    PERFORM public.log_system_write('info', 'email_in', 'inbound mail staged for review',
      jsonb_build_object('draft_id', nid, 'from', sender, 'to', left(btrim(coalesce(p_to, '')), 320),
        'subject', left(btrim(coalesce(p_subject, '')), 300), 'spf', p_spf, 'dkim', p_dkim), NULL, NULL);
  END IF;
  RETURN jsonb_build_object('id', nid, 'dedup', dup);
END $$;

CREATE OR REPLACE FUNCTION email_in_drafts(p_status text DEFAULT 'pending', p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reviews inbound mail.'));
  END IF;
  IF p_status IS NOT NULL AND NOT (p_status = ANY (ARRAY['pending', 'converted', 'discarded'])) THEN
    PERFORM public.wfe_err1('/status', 'invalid', 'Allowed values: pending, converted, discarded.');
  END IF;
  RETURN jsonb_build_object(
    'pending_count', (SELECT count(*) FROM public.email_in_drafts d WHERE d.status = 'pending'),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'received_at', d.received_at, 'message_id', d.message_id,
        'from', d.from_addr, 'to', d.to_addr, 'subject', d.subject, 'body', d.body_text,
        'spf', d.spf, 'dkim', d.dkim, 'status', d.status,
        'review', CASE WHEN d.reviewed_at IS NULL THEN 'null'::jsonb ELSE jsonb_build_object(
          'at', d.reviewed_at, 'by', public.wfe_user_ref(d.reviewed_by), 'note', d.review_note, 'record_id', d.record_id) END)
        ORDER BY d.received_at DESC)
      FROM (SELECT * FROM public.email_in_drafts d
            WHERE p_status IS NULL OR d.status = p_status
            ORDER BY d.received_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) d), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION email_in_draft_review(p_id uuid, p_action text, p_note text, p_record_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.email_in_drafts%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin reviews inbound mail.'));
  END IF;
  PERFORM public.calc_require_reason(p_note);
  IF NOT (p_action = ANY (ARRAY['converted', 'discarded'])) THEN
    PERFORM public.wfe_err1('/action', 'invalid', 'Allowed values: converted, discarded.');
  END IF;
  SELECT * INTO d FROM public.email_in_drafts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/id', 'not_found', 'No inbound-mail draft with this id.'); END IF;
  IF d.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This draft is already reviewed.'));
  END IF;
  IF p_action = 'converted' AND p_record_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.id = p_record_id) THEN
    PERFORM public.wfe_err1('/record_id', 'not_found', 'No register record with this id.');
  END IF;
  UPDATE public.email_in_drafts
     SET status = p_action, review_note = btrim(p_note), reviewed_by = public.app_actor(), reviewed_at = clock_timestamp(),
         record_id = CASE WHEN p_action = 'converted' THEN p_record_id ELSE NULL END
   WHERE id = p_id;
  PERFORM public.log_audit_write('email_in_draft_review', 'email_in_draft', p_id::text,
    jsonb_build_object('status', d.status, 'from', d.from_addr, 'subject', d.subject),
    jsonb_build_object('status', p_action, 'record_id', CASE WHEN p_action = 'converted' THEN to_jsonb(p_record_id) ELSE 'null'::jsonb END),
    btrim(p_note));
  RETURN jsonb_build_object('id', p_id, 'status', p_action);
END $$;

DO $$
BEGIN
  ALTER TABLE email_in_drafts OWNER TO pmis_definer;
  ALTER FUNCTION email_in_drafts_guard() OWNER TO pmis_definer;
  ALTER FUNCTION email_in_cfg() OWNER TO pmis_definer;
  ALTER FUNCTION email_in_settings_state() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_email_in(boolean, text, text[], boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION email_in_receive(text, text, text, text, text, text, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION email_in_drafts(text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION email_in_draft_review(uuid, text, text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION email_in_drafts_guard(), email_in_cfg(), email_in_settings_state(),
    admin_set_email_in(boolean, text, text[], boolean, text, integer), email_in_receive(text, text, text, text, text, text, text, text),
    email_in_drafts(text, integer), email_in_draft_review(uuid, text, text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION email_in_drafts_guard(), email_in_cfg(), email_in_settings_state(),
    admin_set_email_in(boolean, text, text[], boolean, text, integer), email_in_receive(text, text, text, text, text, text, text, text),
    email_in_drafts(text, integer), email_in_draft_review(uuid, text, text, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION email_in_cfg(), email_in_settings_state(),
      admin_set_email_in(boolean, text, text[], boolean, text, integer), email_in_receive(text, text, text, text, text, text, text, text),
      email_in_drafts(text, integer), email_in_draft_review(uuid, text, text, uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): email_in_drafts is correspondence staged for review (KEEP; discarding one is a review
-- decision, not a reset). data_reset_plan() is an accumulating function: patch the stored text idempotently (0361 pattern),
-- never redefine it from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''email_in_drafts''' IN def) = 0 THEN
    IF position('''user_default_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_default_views''', '''user_default_views'', ''email_in_drafts''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.email_in_drafts TO pmis_reset_owner;
