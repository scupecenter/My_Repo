-- 202701021213_email_inbox: email as an inbox source (C5-7). A dedicated intake mailbox receives forwarded mail with a spreadsheet
-- attachment (.xlsx): the gateway posts it to POST /import-intake/email-in, the sender is checked against the intake allowlist,
-- the attachment is read with the free-layout reader, its tables are scored against the imports.inbox rules (the DI-7 rule
-- schema; M5-4 owns the setting and the file-box classifier — this door reads the rules and falls back to the default when
-- the setting is not there yet), classified tables are staged in intake_stage for human review (never auto-accepted), and a
-- table that matches no rule but holds one column of names is kept as a paste preview for the editable preview (M5-8).
-- Every mail is recorded in email_inbox_log (sender + file + result); a rejected or quarantined attachment is quarantined
-- with an automatic reply that explains the reason. The shared gateway token is the one of mail.email_in (0901).
-- Mirror: db/sql/202701021213_email_inbox.sql (kept identical to prisma/migrations/202701021213_email_inbox/migration.sql).
--
-- Additive: one setting (imports.email_inbox), one table (email_inbox_log), eight functions. No table is widened, nothing is
-- deleted, no new permission: the log and the preview are read by the holders of templates edit (the review queue right).

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('imports.email_inbox',
        '{"enabled": false, "mailbox_address": "", "allowed_senders": [], "max_attachment_mb": 5, "reply_on_reject": true, "quarantine_on_reject": true}'::jsonb,
        'C5-7 (10520): the email inbox. Changed only through admin_set_imports_email_inbox.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_email_inbox ON settings;
DROP TRIGGER IF EXISTS b_settings_email_inbox_update ON settings;
DROP TRIGGER IF EXISTS b_settings_email_inbox_delete ON settings;
CREATE TRIGGER b_settings_email_inbox BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'imports.email_inbox') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_email_inbox_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.email_inbox' OR NEW.key = 'imports.email_inbox') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_email_inbox_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'imports.email_inbox') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION imports_email_inbox_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": false, "mailbox_address": "", "allowed_senders": [], "max_attachment_mb": 5, "reply_on_reject": true, "quarantine_on_reject": true}'::jsonb;
  bad text; out jsonb := '{}'::jsonb; arr jsonb; el jsonb; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The email inbox settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled', 'mailbox_address', 'allowed_senders', 'max_attachment_mb', 'reply_on_reject', 'quarantine_on_reject');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'enabled') = 'boolean' THEN out := out || jsonb_build_object('enabled', p -> 'enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'enabled is true or false.');
  ELSE out := out || jsonb_build_object('enabled', d -> 'enabled'); END IF;
  IF jsonb_typeof(p -> 'mailbox_address') = 'string' AND btrim(p ->> 'mailbox_address') = '' THEN
    out := out || jsonb_build_object('mailbox_address', '');
  ELSIF jsonb_typeof(p -> 'mailbox_address') = 'string' AND lower(btrim(p ->> 'mailbox_address')) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    out := out || jsonb_build_object('mailbox_address', lower(btrim(p ->> 'mailbox_address')));
  ELSIF p_strict THEN PERFORM public.wfe_err1('/mailbox_address', 'invalid', 'mailbox_address is empty or an email address.');
  ELSE out := out || jsonb_build_object('mailbox_address', ''); END IF;
  arr := '[]'::jsonb;
  IF jsonb_typeof(p -> 'allowed_senders') = 'array' AND jsonb_array_length(p -> 'allowed_senders') <= 100 THEN
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'allowed_senders') LOOP
      IF jsonb_typeof(el) = 'string' AND (lower(btrim(el #>> '{}')) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR
         lower(btrim(el #>> '{}')) ~ '^@[^@\s]+\.[^@\s]+$') THEN
        arr := arr || jsonb_build_array(lower(btrim(el #>> '{}')));
      ELSIF p_strict THEN PERFORM public.wfe_err1('/allowed_senders', 'invalid', 'Each sender is a full address (name@example.com) or a domain (@example.com).'); END IF;
    END LOOP;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/allowed_senders', 'invalid', 'allowed_senders is a list of at most 100 senders.');
  ELSE arr := '[]'::jsonb; END IF;
  out := out || jsonb_build_object('allowed_senders', arr);
  IF jsonb_typeof(p -> 'max_attachment_mb') = 'number' AND (p ->> 'max_attachment_mb')::numeric = trunc((p ->> 'max_attachment_mb')::numeric) AND (p ->> 'max_attachment_mb')::numeric BETWEEN 1 AND 50 THEN
    out := out || jsonb_build_object('max_attachment_mb', (p ->> 'max_attachment_mb')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/max_attachment_mb', 'invalid', 'max_attachment_mb is a whole number from 1 to 50.');
  ELSE out := out || jsonb_build_object('max_attachment_mb', 5); END IF;
  FOREACH k IN ARRAY ARRAY['reply_on_reject', 'quarantine_on_reject'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, true); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION imports_email_inbox_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.imports_email_inbox_normalize((SELECT value FROM public.settings WHERE key = 'imports.email_inbox'), false)
$$;

CREATE OR REPLACE FUNCTION imports_email_inbox_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.email_inbox';
  RETURN public.imports_email_inbox_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('imports.email_inbox'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_email_inbox(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.imports_email_inbox_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.email_inbox', public.imports_email_inbox_normalize(NULL, false), 'C5-7 (10520): the email inbox. Changed only through admin_set_imports_email_inbox.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.email_inbox' FOR UPDATE;
  cur := public.imports_email_inbox_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('imports.email_inbox') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the email inbox settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.email_inbox';
  res := public.imports_email_inbox_state();
  PERFORM public.log_audit_write('email_inbox_settings_update', 'setting', 'imports.email_inbox', cur, public.imports_email_inbox_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- One row per mail the gateway delivered (accepted, quarantined or rejected): sender, file, result. The attachment itself is
-- never stored — only its name, its SHA-256 and the names it carried. Written only by email_inbox_log_write.
CREATE TABLE email_inbox_log (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id       TEXT,
  sender           TEXT NOT NULL CHECK (char_length(sender) BETWEEN 1 AND 320),
  filename         TEXT NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 200),
  file_sha256      TEXT NOT NULL CHECK (char_length(file_sha256) = 64),
  sheets           TEXT[] NOT NULL DEFAULT '{}',
  selected_sheet   TEXT,
  result           TEXT NOT NULL CHECK (result IN ('staged', 'preview', 'quarantined', 'rejected')),
  staged_count     INT NOT NULL DEFAULT 0 CHECK (staged_count >= 0),
  matched_rules    INT NOT NULL DEFAULT 0 CHECK (matched_rules >= 0),
  reason           TEXT,
  extracted_names  JSONB NOT NULL DEFAULT '[]'::jsonb,
  batch            TEXT,
  reply_queued     BOOLEAN NOT NULL DEFAULT false,
  received_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX email_inbox_log_message_id ON email_inbox_log (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX email_inbox_log_received ON email_inbox_log (received_at DESC);
COMMENT ON TABLE email_inbox_log IS 'C5-7: every mail the email inbox received (sender + file + result). Written only by email_inbox_log_write.';
ALTER TABLE email_inbox_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_inbox_log FORCE ROW LEVEL SECURITY;  -- 9979: forced like every table (no policy: definer doors only)  -- no policy: reads and writes go through the definer doors (email_inbox_log_write, email_inbox_log_json, email_inbox_preview_one); closed to every non-owner role

CREATE OR REPLACE FUNCTION email_inbox_log_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'sham_definer' THEN RETURN coalesce(NEW, OLD); END IF;
  RAISE EXCEPTION 'email_inbox_log changes go through email_inbox_log_write (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER email_inbox_log_guard BEFORE INSERT OR UPDATE OR DELETE ON email_inbox_log FOR EACH ROW EXECUTE FUNCTION email_inbox_log_guard();
CREATE TRIGGER email_inbox_log_no_truncate BEFORE TRUNCATE ON email_inbox_log FOR EACH STATEMENT EXECUTE FUNCTION log_block_mutation();

-- The DI-7 rule schema (M5-4, setting imports.inbox): {enabled, min_score, rules: [{kind, words}]}. Before M5-4 lands the
-- setting is absent and the default answers (disabled inbox, min score 2, no rules): classification then matches nothing and
-- every table falls through to the paste preview or quarantine, never to the queue.
CREATE OR REPLACE FUNCTION email_inbox_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; rules jsonb := '[]'::jsonb; r jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'imports.inbox';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN '{"enabled": false, "min_score": 2, "rules": []}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'rules') = 'array' THEN
    FOR r IN SELECT value FROM jsonb_array_elements(v -> 'rules') LOOP
      IF jsonb_typeof(r) = 'object' AND (r ->> 'kind') IN ('site', 'contractor', 'user') AND jsonb_typeof(r -> 'words') = 'array' THEN
        rules := rules || jsonb_build_array(jsonb_build_object('kind', r ->> 'kind', 'words',
          (SELECT coalesce(jsonb_agg(DISTINCT lower(btrim(w #>> '{}'))), '[]'::jsonb) FROM jsonb_array_elements(r -> 'words') w WHERE jsonb_typeof(w) = 'string' AND btrim(w #>> '{}') <> '')));
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('enabled', coalesce((v ->> 'enabled')::boolean, false),
    'min_score', CASE WHEN jsonb_typeof(v -> 'min_score') = 'number' AND (v ->> 'min_score')::numeric BETWEEN 1 AND 10 THEN (v ->> 'min_score')::int ELSE 2 END,
    'rules', rules);
END $$;

-- The gateway gate: the inbox switch, the shared gateway token of mail.email_in (0901, same double-SHA-256 comparison),
-- the sender on the intake allowlist (a full address or an @domain), and the mail addressed to the intake mailbox when one is set.
-- It never raises: a refusal is an answer, so the caller can quarantine the mail and reply with the reason.
CREATE OR REPLACE FUNCTION email_inbox_gate(p_token text, p_from text, p_to text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.imports_email_inbox_cfg(); mailcfg jsonb; sender text := lower(btrim(coalesce(p_from, ''))); dest text := lower(btrim(coalesce(p_to, '')));
BEGIN
  SELECT value INTO mailcfg FROM public.settings WHERE key = 'mail.email_in';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN jsonb_build_object('ok', false, 'reason', 'email_inbox_disabled'); END IF;
  IF mailcfg IS NULL OR btrim(coalesce(p_token, '')) = '' OR
     sha256(convert_to(encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex'), 'UTF8')) <> sha256(convert_to(coalesce(mailcfg ->> 'token_hash', ''), 'UTF8')) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'email_inbox_unauthorized');
  END IF;
  IF sender = '' OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg -> 'allowed_senders') a
       WHERE sender = a OR (a LIKE '@%' AND sender LIKE '%' || a)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'email_inbox_sender_blocked');
  END IF;
  IF (cfg ->> 'mailbox_address') <> '' AND dest <> (cfg ->> 'mailbox_address') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'email_inbox_wrong_mailbox');
  END IF;
  RETURN jsonb_build_object('ok', true, 'reason', 'ok');
END $$;

-- Finds the log row of a Message-ID, if the gateway already delivered it: a redelivery answers the existing row
-- instead of staging the same names again. Always one row: JSON null when the Message-ID is unknown.
CREATE OR REPLACE FUNCTION email_inbox_log_find(p_message_id text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT jsonb_build_object('id', l.id, 'result', l.result, 'staged_count', l.staged_count, 'batch', l.batch)
    FROM public.email_inbox_log l WHERE l.message_id = left(btrim(coalesce(p_message_id, '')), 200) LIMIT 1), 'null'::jsonb)
$$;

-- Writes one log row. A repeat Message-ID answers the existing row and writes nothing twice.
CREATE OR REPLACE FUNCTION email_inbox_log_write(p_message_id text, p_sender text, p_filename text, p_sha256 text,
  p_sheets text[], p_selected_sheet text, p_result text, p_staged_count int, p_matched_rules int, p_reason text,
  p_names jsonb, p_batch text, p_reply_queued boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.arc19_caller_check('email_inbox_log_write');
  IF p_result NOT IN ('staged', 'preview', 'quarantined', 'rejected') THEN PERFORM public.wfe_err1('/result', 'invalid', 'result is staged, preview, quarantined or rejected.'); END IF;
  IF p_message_id IS NOT NULL AND btrim(p_message_id) <> '' THEN
    SELECT id INTO nid FROM public.email_inbox_log WHERE message_id = left(btrim(p_message_id), 200);
    IF nid IS NOT NULL THEN RETURN nid; END IF;
  END IF;
  INSERT INTO public.email_inbox_log (message_id, sender, filename, file_sha256, sheets, selected_sheet, result, staged_count, matched_rules, reason, extracted_names, batch, reply_queued)
  VALUES (NULLIF(left(btrim(coalesce(p_message_id, '')), 200), ''), left(btrim(p_sender), 320), left(btrim(p_filename), 200),
    left(btrim(p_sha256), 64), coalesce(p_sheets, ARRAY[]::text[]), NULLIF(left(btrim(coalesce(p_selected_sheet, '')), 200), ''),
    p_result, greatest(coalesce(p_staged_count, 0), 0), greatest(coalesce(p_matched_rules, 0), 0),
    NULLIF(left(btrim(coalesce(p_reason, '')), 500), ''), coalesce(p_names, '[]'::jsonb), NULLIF(left(btrim(coalesce(p_batch, '')), 80), ''), coalesce(p_reply_queued, false))
  RETURNING id INTO nid;
  PERFORM public.log_system_write('info', 'email_inbox', 'email inbox mail recorded',
    jsonb_build_object('log_id', nid, 'from', left(btrim(p_sender), 320), 'file', left(btrim(p_filename), 200), 'result', p_result,
      'staged', greatest(coalesce(p_staged_count, 0), 0), 'reason', p_reason), NULL, NULL);
  RETURN nid;
END $$;

-- The log for the review queue (holders of templates edit, the queue right). Rows carry the sender, the file, the result and
-- the batch, so a reviewer can open the staged names in the queue; the attachment itself is never shown.
CREATE OR REPLACE FUNCTION email_inbox_log_json(p_result text DEFAULT NULL, p_sender text DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The email inbox log needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  IF p_result IS NOT NULL AND p_result NOT IN ('staged', 'preview', 'quarantined', 'rejected') THEN
    PERFORM public.wfe_err1('/result', 'invalid', 'result is staged, preview, quarantined or rejected.');
  END IF;
  RETURN jsonb_build_object(
    'counts', (SELECT coalesce(jsonb_object_agg(result, n), '{}'::jsonb) FROM (SELECT result, count(*)::int AS n FROM public.email_inbox_log GROUP BY result) c),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'message_id', l.message_id, 'sender', l.sender, 'filename', l.filename, 'sheets', l.sheets,
        'selected_sheet', l.selected_sheet, 'result', l.result, 'staged_count', l.staged_count, 'matched_rules', l.matched_rules,
        'reason', l.reason, 'batch', l.batch, 'reply_queued', l.reply_queued, 'received_at', l.received_at,
        'preview_count', coalesce(jsonb_array_length(l.extracted_names), 0))
      ORDER BY l.received_at DESC)
      FROM (SELECT * FROM public.email_inbox_log l
            WHERE (p_result IS NULL OR l.result = p_result)
              AND (p_sender IS NULL OR l.sender ILIKE '%' || left(btrim(p_sender), 320) || '%')
            ORDER BY l.received_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) l), '[]'::jsonb));
END $$;

-- One log row with its extracted names (the paste preview). The names are the names of one sheet that matched no rule:
-- they wait here for the editable preview (M5-8); nothing is staged from them by reading.
CREATE OR REPLACE FUNCTION email_inbox_preview_one(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.email_inbox_log%ROWTYPE;
BEGIN
  IF NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The email inbox log needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  SELECT * INTO l FROM public.email_inbox_log WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/id', 'not_found', 'No email inbox row with this id.'); END IF;
  RETURN jsonb_build_object('id', l.id, 'message_id', l.message_id, 'sender', l.sender, 'filename', l.filename, 'sheets', l.sheets,
    'selected_sheet', l.selected_sheet, 'result', l.result, 'staged_count', l.staged_count, 'matched_rules', l.matched_rules,
    'reason', l.reason, 'batch', l.batch, 'received_at', l.received_at, 'extracted_names', l.extracted_names);
END $$;

-- Chooses which sheet of a multi-sheet attachment the preview shows. The names were extracted for every sheet at receive
-- time, so choosing a sheet re-reads nothing: it only moves the pointer, audited.
CREATE OR REPLACE FUNCTION email_inbox_preview_sheet(p_id uuid, p_sheet text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.email_inbox_log%ROWTYPE;
BEGIN
  PERFORM public.arc19_caller_check('email_inbox_preview_sheet');
  IF NOT public.app_can('templates', 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The email inbox log needs templates edit for all regions (System Admin or a delegate).'));
  END IF;
  SELECT * INTO l FROM public.email_inbox_log WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/id', 'not_found', 'No email inbox row with this id.'); END IF;
  IF NOT (btrim(coalesce(p_sheet, '')) = ANY (l.sheets)) THEN
    PERFORM public.wfe_err1('/sheet', 'invalid', 'sheet is one of the sheets of this attachment.');
  END IF;
  UPDATE public.email_inbox_log SET selected_sheet = btrim(p_sheet) WHERE id = p_id;
  PERFORM public.log_audit_write('email_inbox_sheet', 'email_inbox_log', p_id::text,
    jsonb_build_object('selected_sheet', l.selected_sheet), jsonb_build_object('selected_sheet', btrim(p_sheet)), 'choose the preview sheet');
  RETURN public.email_inbox_preview_one(p_id);
END $$;

-- Stages names of one kind from the gateway, the intake_stage loop (1629) without a signed-in actor: a name already waiting is
-- not staged twice, a name that already means a record (code or active alias) is not staged, the match engine scores the rest
-- and a match is pre-selected. Nothing is linked or accepted here: the rows wait in the review queue. The system log records
-- the batch (the actor is the gateway, not a person).
CREATE OR REPLACE FUNCTION email_inbox_stage(p_batch text, p_kind text, p_values jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; b text := left(coalesce(nullif(btrim(p_batch), ''), 'batch ' || to_char(now(), 'YYYY-MM-DD HH24:MI')), 80);
  e jsonb; v text; src text; nv text; m jsonb; top jsonb; staged int := 0; known int := 0; dup int := 0; skipped int := 0; sel boolean;
BEGIN
  PERFORM public.arc19_caller_check('email_inbox_stage');
  IF p_kind IS NULL OR p_kind NOT IN ('site', 'contractor', 'user') THEN errs := errs || public.reg_err_item('/kind', 'invalid', 'kind is site, contractor or user.'); END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'array' OR jsonb_array_length(p_values) NOT BETWEEN 1 AND 500 THEN
    errs := errs || public.reg_err_item('/values', 'invalid', 'A list of 1 to 500 names.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR e IN SELECT x FROM jsonb_array_elements(p_values) AS x LOOP
    v := btrim(CASE WHEN jsonb_typeof(e) = 'string' THEN e #>> '{}' ELSE e ->> 'value' END);
    src := CASE WHEN jsonb_typeof(e) = 'object' THEN left(e ->> 'source', 200) END;
    nv := public.alias_norm(v);
    IF v IS NULL OR nv = '' OR char_length(v) > 200 THEN skipped := skipped + 1; CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.intake_staged s WHERE s.kind = p_kind AND s.value_norm = nv AND s.status = 'pending') THEN dup := dup + 1; CONTINUE; END IF;
    m := public.data_match(p_kind, v, 5);
    top := m -> 'candidates' -> 0;
    IF m ->> 'decision' = 'match' AND top ->> 'reason' IN ('code', 'alias') THEN known := known + 1; CONTINUE; END IF;
    sel := m ->> 'decision' = 'match';
    INSERT INTO public.intake_staged (batch, kind, value, value_norm, source, decision, top_score, candidates, preselected, created_by)
    VALUES (b, p_kind, left(v, 200), nv, src, m ->> 'decision', (top ->> 'score')::int, m -> 'candidates', sel, NULL);
    staged := staged + 1;
  END LOOP;
  PERFORM public.log_system_write('info', 'email_inbox', 'email inbox batch staged for review',
    jsonb_build_object('batch', b, 'kind', p_kind, 'staged', staged, 'already_known', known, 'already_waiting', dup, 'skipped', skipped), NULL, NULL);
  RETURN jsonb_build_object('batch', b, 'staged', staged, 'already_known', known, 'already_waiting', dup, 'skipped', skipped);
END $$;

-- Tells the reviewers (System Admins: the group that can always review the queue) that a mail staged a batch, in-app, with a
-- link to the review queue. The recipient set is one query: the reviewer-notification carrier (C5-6) replaces it with the
-- templates-edit holders when it lands. One notice per mail (the file name is in the title, so no two mails share one).
CREATE OR REPLACE FUNCTION email_inbox_notify_reviewers(p_filename text, p_count int, p_batch text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0;
BEGIN
  PERFORM public.arc19_caller_check('email_inbox_notify_reviewers');
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  SELECT DISTINCT gm.user_id, 'in_app'::"NotifyChannel", 'system',
    left('Email inbox: ' || btrim(p_filename) || ' staged (' || greatest(coalesce(p_count, 0), 0) || ' names)', 200),
    left('From the email inbox. ' || greatest(coalesce(p_count, 0), 0) || ' names are waiting in the review queue (batch ' || left(btrim(coalesce(p_batch, '')), 80) || ').', 500),
    '/admin/settings/data/mapping', 'admin.settings'
  FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
  JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Queues the automatic reply to a rejected or quarantined mail (the reason, in plain text). The outbox worker sends it; the
-- dedup key means a redelivered mail is answered once. Best-effort by design: the caller never fails the receive on it.
CREATE OR REPLACE FUNCTION email_inbox_reply(p_to text, p_subject text, p_body text, p_dedup text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.mail_enqueue_internal('email_inbox_rejected', lower(btrim(p_to)), NULL,
    left(btrim(p_subject), 200), left(btrim(p_body), 20000),
    left('email-inbox:' || btrim(coalesce(p_dedup, '')), 200), false, jsonb_build_object('via', 'email_inbox'));
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE email_inbox_log OWNER TO sham_definer;
  ALTER FUNCTION email_inbox_log_guard() OWNER TO sham_definer;
  REVOKE ALL ON TABLE email_inbox_log FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE ON email_inbox_log TO sham_definer;
  FOREACH f IN ARRAY ARRAY['imports_email_inbox_normalize(jsonb,boolean)', 'imports_email_inbox_cfg()', 'imports_email_inbox_state()',
    'admin_set_imports_email_inbox(jsonb,text,integer)', 'email_inbox_rules()', 'email_inbox_gate(text,text,text)',
    'email_inbox_log_write(text,text,text,text,text[],text,text,integer,integer,text,jsonb,text,boolean)',
    'email_inbox_log_find(text)', 'email_inbox_log_json(text,text,integer)', 'email_inbox_preview_one(uuid)', 'email_inbox_preview_sheet(uuid,text)',
    'email_inbox_stage(text,text,jsonb)', 'email_inbox_notify_reviewers(text,integer,text)', 'email_inbox_reply(text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION imports_email_inbox_state() TO sham_app;
    GRANT EXECUTE ON FUNCTION admin_set_imports_email_inbox(jsonb, text, integer) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_rules() TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_gate(text, text, text) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_log_write(text, text, text, text, text[], text, text, integer, integer, text, jsonb, text, boolean) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_log_find(text) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_log_json(text, text, integer) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_preview_one(uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_preview_sheet(uuid, text) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_stage(text, text, jsonb) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_notify_reviewers(text, integer, text) TO sham_app;
    GRANT EXECUTE ON FUNCTION email_inbox_reply(text, text, text, text) TO sham_app;
    REVOKE ALL ON FUNCTION imports_email_inbox_normalize(jsonb, boolean) FROM sham_app;
    REVOKE ALL ON FUNCTION imports_email_inbox_cfg() FROM sham_app;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE 'REVOKE ALL ON TABLE email_inbox_log FROM sham_app, sham_app';
    END IF;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('email_inbox_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'imports.email_inbox', 'read', 'imports_email_inbox_state', 'write', 'admin_set_imports_email_inbox',
          'table', 'email_inbox_log', 'audit', jsonb_build_array('email_inbox_settings_update', 'email_inbox_sheet')),
        'C5-7: email as an inbox source (migration 10520).');
