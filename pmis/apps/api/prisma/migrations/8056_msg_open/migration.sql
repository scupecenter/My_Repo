-- Reconciled with 4256_chat_mentions_attachments (FT-10): one message_attachments (uploaded_by, thread_id), union rls_select, 6-arg union doors (#2003).
-- 8056_msg_open: open internal messaging, step M1 of the 2026-12-02 communication program (owner decision D1 of 2026-12-02).
-- Mirror: db/sql/8056_msg_open.sql (kept identical to prisma/migrations/8056_msg_open/migration.sql).
--
-- Additive. Everything new is OFF until a System Admin (or an all-regions delegate of admin.settings) turns on the guarded
-- setting messaging.features (Settings > Messaging); while it is off, threads behave exactly as migration 0011 left them
-- (the direct-manager rule, no attachments, no links, no edit or delete). When it is on:
--   * any registered user can start a thread with any other registered user (D1; blocked and break-glass users stay unreachable);
--   * a message can carry attachments (the encrypted store of 0048, the same virus-scan quarantine) and links to a site, a
--     register or a register record, shown as chips;
--   * the author can edit or delete a message inside admin-set windows; the original text is kept in message_versions and a
--     deleted message stays as a tombstone; a message can be forwarded to another person;
--   * read state is kept per message (message_reads), shown to the thread's participants only;
--   * the recipient is told in-app (kind message_received; internal only - no e-mail or SMS, per the program scope).
-- Writes stay behind SECURITY DEFINER doors; pmis_app only reads, filtered by row-level security. No new permission key or
-- role: edit and delete are enforced by ownership and the windows in the database.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The guarded setting (pattern of 0833, comments.threads)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('messaging.features', '{"enabled": false}'::jsonb,
  'M1 (8056): open internal messaging and its options. Changed only through admin_set_messaging_features.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_messaging_features ON settings;
DROP TRIGGER IF EXISTS b_settings_messaging_features_update ON settings;
DROP TRIGGER IF EXISTS b_settings_messaging_features_delete ON settings;
CREATE TRIGGER b_settings_messaging_features BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'messaging.features') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_messaging_features_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'messaging.features' OR NEW.key = 'messaging.features') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_messaging_features_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'messaging.features') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION messaging_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  b  CONSTANT text[] := ARRAY['enabled','allow_edit','allow_delete','allow_forward','allow_record_links','show_read_state'];
  d  CONSTANT jsonb := '{"enabled": false, "allow_edit": true, "edit_window_minutes": 15, "allow_delete": true, "delete_window_minutes": 60,
    "allow_forward": true, "max_body_length": 5000, "max_attachments_per_message": 5, "max_attachment_size_mb": 25,
    "allowed_attachment_types": ["pdf","png","jpg","jpeg","webp","gif","docx","xlsx","pptx","csv","txt","zip"],
    "allow_record_links": true, "max_record_links": 5, "show_read_state": true, "recipient_id_display": "employee_id"}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'messaging.features';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY b LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['edit_window_minutes','delete_window_minutes','max_body_length','max_attachments_per_message','max_attachment_size_mb','max_record_links'] LOOP
    IF jsonb_typeof(v -> k) = 'number' AND (v ->> k)::numeric BETWEEN 1 AND 100000 THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'allowed_attachment_types') = 'array'
     AND (SELECT count(*) FROM jsonb_array_elements_text(v -> 'allowed_attachment_types') e(x) WHERE x ~ '^[a-z0-9]{1,10}$')
         = jsonb_array_length(v -> 'allowed_attachment_types')
     AND jsonb_array_length(v -> 'allowed_attachment_types') BETWEEN 1 AND 40 THEN
    out := jsonb_set(out, ARRAY['allowed_attachment_types'], v -> 'allowed_attachment_types');
  END IF;
  IF v ->> 'recipient_id_display' IN ('employee_id', 'email') THEN out := jsonb_set(out, ARRAY['recipient_id_display'], to_jsonb(v ->> 'recipient_id_display')); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION messaging_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.messaging_features() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION messaging_features_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'messaging.features';
  RETURN public.messaging_features() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('messaging.features'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- Writes the whole closed shape at once (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited).
CREATE OR REPLACE FUNCTION admin_set_messaging_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; clean jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the messaging settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the messaging options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','allow_edit','edit_window_minutes','allow_delete','delete_window_minutes','allow_forward',
        'max_body_length','max_attachments_per_message','max_attachment_size_mb','allowed_attachment_types',
        'allow_record_links','max_record_links','show_read_state','recipient_id_display')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown messaging option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','allow_edit','allow_delete','allow_forward','allow_record_links','show_read_state'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['edit_window_minutes','delete_window_minutes','max_body_length','max_attachments_per_message','max_attachment_size_mb','max_record_links'] LOOP
    IF p_value ? k AND (jsonb_typeof(p_value -> k) <> 'number' OR (p_value ->> k)::numeric NOT BETWEEN 1 AND 100000) THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is a positive number.'); END IF;
  END LOOP;
  IF p_value ? 'allowed_attachment_types'
     AND (jsonb_typeof(p_value -> 'allowed_attachment_types') <> 'array'
          OR jsonb_array_length(p_value -> 'allowed_attachment_types') NOT BETWEEN 1 AND 40
          OR (SELECT count(*) FROM jsonb_array_elements_text(p_value -> 'allowed_attachment_types') e(x) WHERE x ~ '^[a-z0-9]{1,10}$')
             <> jsonb_array_length(p_value -> 'allowed_attachment_types')) THEN
    PERFORM public.wfe_err1('/allowed_attachment_types', 'invalid', 'A list of lower-case file extensions, 1 to 40.');
  END IF;
  IF p_value ? 'recipient_id_display' AND p_value ->> 'recipient_id_display' NOT IN ('employee_id', 'email') THEN
    PERFORM public.wfe_err1('/recipient_id_display', 'invalid', 'employee_id or email.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('messaging.features', '{"enabled": false}'::jsonb,
    'M1 (8056): open internal messaging and its options. Changed only through admin_set_messaging_features.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'messaging.features' FOR UPDATE;
  cur := public.messaging_features_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.messaging_features();
  clean := before || p_value;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'messaging.features';
  PERFORM public.log_audit_write('messaging_features_update', 'setting', 'messaging.features', before, clean, btrim(p_reason));
  RETURN public.messaging_features_state();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.messages
  ADD COLUMN edited_at TIMESTAMPTZ(6),
  ADD COLUMN deleted_at TIMESTAMPTZ(6),
  ADD COLUMN deleted_by UUID REFERENCES users(id),
  ADD COLUMN forwarded_from UUID REFERENCES public.messages(id) ON DELETE SET NULL;

ALTER TABLE public.messages DROP CONSTRAINT messages_body_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_body_check CHECK (char_length(body) <= 5000 AND (deleted_at IS NOT NULL OR char_length(btrim(body)) >= 1));

-- When 4256_chat_mentions_attachments (FT-10) applied first, its message_attachments stays: same shape, uploaded_by/thread_id
-- naming, staged rows kept. This create covers a database without it, and the alter brings thread_id to either origin.
CREATE TABLE IF NOT EXISTS public.message_attachments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id     UUID REFERENCES public.message_threads(id) ON DELETE CASCADE,
  message_id    UUID REFERENCES public.messages(id) ON DELETE CASCADE,   -- null while the upload waits to be sent
  uploaded_by   UUID NOT NULL REFERENCES users(id),
  original_name TEXT NOT NULL CHECK (char_length(btrim(original_name)) BETWEEN 1 AND 300),
  ext           TEXT NOT NULL CHECK (ext ~ '^[a-z0-9]{1,10}$'),
  mime_type     TEXT NOT NULL CHECK (char_length(mime_type) BETWEEN 3 AND 120),
  size_bytes    BIGINT NOT NULL CHECK (size_bytes >= 0),
  sha256        TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key   TEXT NOT NULL,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
ALTER TABLE public.message_attachments ADD COLUMN IF NOT EXISTS thread_id UUID REFERENCES public.message_threads(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS message_attachments_msg ON public.message_attachments (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS message_attachments_pending ON public.message_attachments (uploaded_by) WHERE message_id IS NULL;

CREATE TABLE public.message_links (
  message_id   UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  position     INT NOT NULL DEFAULT 0,
  link_kind    TEXT NOT NULL CHECK (link_kind IN ('site', 'register', 'record')),
  site_id      UUID REFERENCES sites(id),
  register_key TEXT,
  entity_id    TEXT,
  label        TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 200),
  PRIMARY KEY (message_id, position),
  -- the label is the chip (a snapshot written by the sender); the live keys ride along only when the sender named them
  CHECK (link_kind <> 'site' OR (register_key IS NULL AND entity_id IS NULL)),
  CHECK (link_kind <> 'register' OR (site_id IS NULL AND entity_id IS NULL)),
  CHECK (link_kind <> 'record' OR (register_key IS NOT NULL AND entity_id IS NOT NULL AND site_id IS NULL))
);
CREATE INDEX message_links_target ON public.message_links (link_kind, register_key, entity_id);

CREATE TABLE public.message_versions (
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  version    INT NOT NULL,
  body       TEXT NOT NULL,
  saved_at   TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
  saved_by   UUID NOT NULL REFERENCES users(id),
  PRIMARY KEY (message_id, version)
);

CREATE TABLE public.message_reads (
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id),
  read_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX message_reads_user ON public.message_reads (user_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Doors
-- ---------------------------------------------------------------------------------------------------------------------
-- Who may start: open mode (D1) = any active user to any other active user; off = the 0011 rule, unchanged.
CREATE OR REPLACE FUNCTION msg_can_start(p_from uuid, p_to uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_from IS DISTINCT FROM p_to AND EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND status = 'active' AND NOT is_break_glass)
     AND (public.messaging_open()
          OR public.app_user_is_system_admin(p_from)
          OR EXISTS (SELECT 1 FROM public.users WHERE id = p_from AND manager_id = p_to)
          OR EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND manager_id = p_from))
$$;

-- An upload becomes a real attachment: limits and the feature switch live here.
CREATE OR REPLACE FUNCTION msg_attachment_register(p_meta jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.messaging_features(); aid uuid;
  p_name text := p_meta ->> 'original_name'; p_ext text := lower(p_meta ->> 'ext'); p_mime text := p_meta ->> 'mime_type';
  p_size bigint := (p_meta ->> 'size_bytes')::bigint; p_sha text := p_meta ->> 'sha256'; p_key text := p_meta ->> 'storage_key';
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'attachments are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'a file needs a name' USING ERRCODE = 'check_violation'; END IF;
  IF p_ext IS NULL OR NOT (p_ext ~ '^[a-z0-9]{1,10}$') OR NOT (f -> 'allowed_attachment_types' ? p_ext) THEN
    RAISE EXCEPTION 'files of this type are not allowed in messages' USING ERRCODE = 'check_violation'; END IF;
  IF p_size IS NULL OR p_size < 0 OR p_size > (f ->> 'max_attachment_size_mb')::bigint * 1048576 THEN
    RAISE EXCEPTION 'the file is too large for messages' USING ERRCODE = 'check_violation'; END IF;
  IF p_sha IS NULL OR NOT (p_sha ~ '^[0-9a-f]{64}$') OR p_key IS NULL OR NOT (p_key ~ '^[A-Za-z0-9/_-]{6,200}$') THEN
    RAISE EXCEPTION 'the stored file is not valid' USING ERRCODE = 'check_violation'; END IF;
  -- P-L11: pending uploads of one person are capped (25 MB in total, 20 files); a sent or cleaned-up upload frees the room.
  IF (SELECT coalesce(sum(size_bytes), 0) FROM public.message_attachments WHERE uploaded_by = a AND message_id IS NULL) + p_size > 26214400
     OR (SELECT count(*) FROM public.message_attachments WHERE uploaded_by = a AND message_id IS NULL) >= 20 THEN
    RAISE EXCEPTION 'too many unsent files: send or remove them first' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_attachments (uploaded_by, original_name, ext, mime_type, size_bytes, sha256, storage_key)
  VALUES (a, btrim(p_name), p_ext, coalesce(p_mime, 'application/octet-stream'), p_size, p_sha, p_key) RETURNING id INTO aid;
  RETURN aid;
END $$;

-- P-L11: a link target must be one the sender may view (the grid right of its module, in the target's region). Internal; no door.
CREATE OR REPLACE FUNCTION msg_link_require_view(p_module text, p_region int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[] := public.wf_actor_regions(p_module, 'view');
BEGIN
  IF regs IS NOT NULL AND (cardinality(regs) = 0 OR (p_region IS NOT NULL AND NOT (p_region = ANY (regs)))) THEN
    RAISE EXCEPTION 'you cannot link a record you cannot view' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

-- P-L11: the caller's own unsent uploads older than a day are dropped; the storage keys come back so the API removes the stored bytes.
CREATE OR REPLACE FUNCTION msg_pending_purge() RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); keys text[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  WITH d AS (DELETE FROM public.message_attachments WHERE uploaded_by = a AND message_id IS NULL AND created_at < now() - interval '1 day' RETURNING storage_key)
  SELECT coalesce(array_agg(storage_key), ARRAY[]::text[]) INTO keys FROM d;
  RETURN keys;
END $$;

-- The record chips of one message, validated and labelled at send time (labels are snapshots, not live joins).
CREATE OR REPLACE FUNCTION msg_links_write(p_message uuid, p_links jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f jsonb := public.messaging_features(); e jsonb; n int := 0; lbl text; sid uuid; rkey text; eid text;
BEGIN
  IF p_links IS NULL OR jsonb_typeof(p_links) <> 'array' OR jsonb_array_length(p_links) = 0 THEN RETURN; END IF;
  IF jsonb_array_length(p_links) > (f ->> 'max_record_links')::int THEN
    RAISE EXCEPTION 'a message links at most % records', (f ->> 'max_record_links') USING ERRCODE = 'check_violation'; END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_links) LOOP
    n := n + 1;
    -- the label is the chip: a snapshot the sender wrote, stored as sent (never a server-side join, so nothing leaks through it)
    lbl := btrim(coalesce(e ->> 'label', ''));
    IF lbl = '' THEN RAISE EXCEPTION 'a message link needs a label' USING ERRCODE = 'check_violation'; END IF;
    CASE e ->> 'kind'
      WHEN 'site' THEN
        sid := nullif(e ->> 'site_id', '')::uuid;
        -- P-L11: a named site is checked against the sender's view; a label-only chip is the sender's own text
        IF sid IS NOT NULL AND EXISTS (SELECT 1 FROM public.sites WHERE id = sid) THEN
          PERFORM public.msg_link_require_view('sites', (SELECT region_id FROM public.sites WHERE id = sid)); END IF;
        INSERT INTO public.message_links (message_id, position, link_kind, site_id, label) VALUES (p_message, n, 'site', sid, lbl);
      WHEN 'register' THEN
        rkey := nullif(e ->> 'register_key', '');
        IF rkey IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = rkey) THEN
          PERFORM public.msg_link_require_view(public.reg_module(rkey), NULL); END IF;
        INSERT INTO public.message_links (message_id, position, link_kind, register_key, label) VALUES (p_message, n, 'register', rkey, lbl);
      WHEN 'record' THEN
        rkey := nullif(e ->> 'register_key', ''); eid := nullif(e ->> 'entity_id', '');
        IF rkey IS NULL OR eid IS NULL THEN RAISE EXCEPTION 'a record link names its register and record' USING ERRCODE = 'check_violation'; END IF;
        INSERT INTO public.message_links (message_id, position, link_kind, register_key, entity_id, label) VALUES (p_message, n, 'record', rkey, eid, lbl);
      ELSE
        RAISE EXCEPTION 'unknown message link kind' USING ERRCODE = 'check_violation';
    END CASE;
  END LOOP;
END $$;

-- Claims the sender's pending uploads for one message.
CREATE OR REPLACE FUNCTION msg_attachments_claim(p_message uuid, p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.messaging_features();
BEGIN
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN; END IF;
  IF array_length(p_ids, 1) > (f ->> 'max_attachments_per_message')::int THEN
    RAISE EXCEPTION 'a message carries at most % files', (f ->> 'max_attachments_per_message') USING ERRCODE = 'check_violation'; END IF;
  -- A reply skips a file that is not claimable (already sent or not mine); the start doors refuse it up front.
  UPDATE public.message_attachments SET message_id = p_message, thread_id = (SELECT m.thread_id FROM public.messages m WHERE m.id = p_message)
  WHERE id = ANY (p_ids) AND uploaded_by = a AND message_id IS NULL;
END $$;

DROP FUNCTION public.msg_start(uuid, text, text);
CREATE FUNCTION msg_start(p_to uuid, p_subject text, p_body text, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid; mid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_can_start(a, p_to) THEN
    RAISE EXCEPTION 'you can message your direct manager and the people who report to you' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0 AND NOT public.messaging_open())
     OR (p_links IS NOT NULL AND jsonb_array_length(coalesce(p_links, '[]'::jsonb)) > 0 AND NOT ((public.messaging_features() ->> 'enabled')::boolean AND (public.messaging_features() ->> 'allow_record_links')::boolean)) THEN
    RAISE EXCEPTION 'attachments and record links need open messaging' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.message_threads (subject, created_by) VALUES (btrim(p_subject), a) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  INSERT INTO public.messages (thread_id, author_id, body, is_original) VALUES (tid, a, p_body, true) RETURNING id INTO mid;
  IF p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0
     AND (SELECT count(*) FROM public.message_attachments WHERE id = ANY (p_attachments) AND uploaded_by = a AND message_id IS NULL) <> array_length(p_attachments, 1) THEN
    RAISE EXCEPTION 'an attachment is not yours or was already sent' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (p_to, 'in_app', 'message_received', btrim(p_subject), left(btrim(p_body), 140), '/messages/' || tid::text);
  RETURN tid;
END $$;

DROP FUNCTION public.msg_reply(uuid, text);
CREATE FUNCTION msg_reply(p_thread uuid, p_body text, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid; subj text; other uuid;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0 AND NOT public.messaging_open())
     OR (p_links IS NOT NULL AND jsonb_array_length(coalesce(p_links, '[]'::jsonb)) > 0 AND NOT ((public.messaging_features() ->> 'enabled')::boolean AND (public.messaging_features() ->> 'allow_record_links')::boolean)) THEN
    RAISE EXCEPTION 'attachments and record links need open messaging' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.messages (thread_id, author_id, body) VALUES (p_thread, a, p_body) RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread RETURNING subject INTO subj;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  SELECT p.user_id INTO other FROM public.message_participants p WHERE p.thread_id = p_thread AND p.user_id <> a;
  IF other IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (other, 'in_app', 'message_received', subj, left(btrim(p_body), 140), '/messages/' || p_thread::text);
  END IF;
  RETURN mid;
END $$;

-- Union doors with FT-10 (4256), for the branch that carries both (#2003): mentions, attachments and record links in one send.
-- These call msg_mentions / msg_notify_mentions from 4256; on a database without 4256 they exist but are never called.
CREATE OR REPLACE FUNCTION msg_start(p_to uuid, p_subject text, p_body text, p_mentions uuid[], p_attachments uuid[], p_links jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid; mid uuid; ment uuid[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_can_start(a, p_to) THEN
    RAISE EXCEPTION 'you can message your direct manager and the people who report to you' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0 AND NOT public.messaging_open())
     OR (p_links IS NOT NULL AND jsonb_array_length(coalesce(p_links, '[]'::jsonb)) > 0 AND NOT ((public.messaging_features() ->> 'enabled')::boolean AND (public.messaging_features() ->> 'allow_record_links')::boolean)) THEN
    RAISE EXCEPTION 'attachments and record links need open messaging' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.message_threads (subject, created_by) VALUES (btrim(p_subject), a) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  ment := public.msg_mentions(tid, p_mentions);
  INSERT INTO public.messages (thread_id, author_id, body, is_original, mention_user_ids)
  VALUES (tid, a, p_body, true, ment) RETURNING id INTO mid;
  IF p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0
     AND (SELECT count(*) FROM public.message_attachments WHERE id = ANY (p_attachments) AND uploaded_by = a AND message_id IS NULL) <> array_length(p_attachments, 1) THEN
    RAISE EXCEPTION 'an attachment is not yours or was already sent' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  -- A mentioned recipient is told by the mention (the mention links to the thread); message_received is only for an unmentioned recipient.
  IF NOT (p_to = ANY(coalesce(ment, '{}'::uuid[]))) THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (p_to, 'in_app', 'message_received', btrim(p_subject), left(btrim(p_body), 140), '/messages/' || tid::text);
  END IF;
  PERFORM public.msg_notify_mentions(tid, p_body, p_mentions);
  RETURN tid;
END $$;

CREATE OR REPLACE FUNCTION msg_reply(p_thread uuid, p_body text, p_mentions uuid[], p_attachments uuid[], p_links jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid; subj text; other uuid; ment uuid[];
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0 AND NOT public.messaging_open())
     OR (p_links IS NOT NULL AND jsonb_array_length(coalesce(p_links, '[]'::jsonb)) > 0 AND NOT ((public.messaging_features() ->> 'enabled')::boolean AND (public.messaging_features() ->> 'allow_record_links')::boolean)) THEN
    RAISE EXCEPTION 'attachments and record links need open messaging' USING ERRCODE = 'insufficient_privilege';
  END IF;
  ment := public.msg_mentions(p_thread, p_mentions);
  INSERT INTO public.messages (thread_id, author_id, body, mention_user_ids)
  VALUES (p_thread, a, p_body, ment) RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread RETURNING subject INTO subj;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  SELECT p.user_id INTO other FROM public.message_participants p WHERE p.thread_id = p_thread AND p.user_id <> a;
  -- A mentioned participant is told by the mention; message_received is only for an unmentioned one.
  IF other IS NOT NULL AND NOT (other = ANY(coalesce(ment, '{}'::uuid[]))) THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (other, 'in_app', 'message_received', subj, left(btrim(p_body), 140), '/messages/' || p_thread::text);
  END IF;
  PERFORM public.msg_notify_mentions(p_thread, p_body, p_mentions);
  RETURN mid;
END $$;

-- Edit: the author, inside the window, while the feature is on. The replaced text is kept in message_versions.
CREATE OR REPLACE FUNCTION msg_edit(p_message uuid, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.messaging_features(); m public.messages%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'allow_edit')::boolean) THEN
    RAISE EXCEPTION 'editing messages is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL OR NOT public.msg_is_participant(m.thread_id) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF m.author_id <> a THEN RAISE EXCEPTION 'only the author edits a message' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'a deleted message cannot be edited' USING ERRCODE = 'check_violation'; END IF;
  IF clock_timestamp() > m.created_at + make_interval(mins => (f ->> 'edit_window_minutes')::int) THEN
    RAISE EXCEPTION 'the edit window has closed' USING ERRCODE = 'check_violation'; END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 1 AND (f ->> 'max_body_length')::int THEN
    RAISE EXCEPTION 'the message text is empty or too long' USING ERRCODE = 'check_violation'; END IF;
  -- no GROUP BY: the aggregate must return one row even when the message has no versions yet (a GROUP BY over an empty set returns none)
  INSERT INTO public.message_versions (message_id, version, body, saved_by)
  SELECT m.id, coalesce(max(v.version), 0) + 1, m.body, a FROM public.message_versions v WHERE v.message_id = m.id;
  UPDATE public.messages SET body = p_body, edited_at = clock_timestamp() WHERE id = m.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('message_edited', 'message', m.id::text, jsonb_build_object('thread_id', m.thread_id), a);
END $$;

-- Delete: the author, inside the window. The row stays as a tombstone; the text stays in the record (the doors that read blank it; message_versions keeps the history).
CREATE OR REPLACE FUNCTION msg_delete(p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.messaging_features(); m public.messages%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT ((f ->> 'enabled')::boolean AND (f ->> 'allow_delete')::boolean) THEN
    RAISE EXCEPTION 'deleting messages is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL OR NOT public.msg_is_participant(m.thread_id) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF m.author_id <> a THEN RAISE EXCEPTION 'only the author deletes a message' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF m.deleted_at IS NOT NULL THEN RETURN; END IF;
  IF clock_timestamp() > m.created_at + make_interval(mins => (f ->> 'delete_window_minutes')::int) THEN
    RAISE EXCEPTION 'the delete window has closed' USING ERRCODE = 'check_violation'; END IF;
  -- no GROUP BY: the aggregate must return one row even when the message has no versions yet
  INSERT INTO public.message_versions (message_id, version, body, saved_by)
  SELECT m.id, coalesce(max(v.version), 0) + 1, m.body, a FROM public.message_versions v WHERE v.message_id = m.id;
  UPDATE public.messages SET deleted_at = clock_timestamp(), deleted_by = a WHERE id = m.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('message_deleted', 'message', m.id::text, jsonb_build_object('thread_id', m.thread_id), a);
END $$;

-- Forward: a participant copies a message to the direct thread with another user (started when needed).
CREATE OR REPLACE FUNCTION msg_forward(p_message uuid, p_to uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); m public.messages%ROWTYPE; tid uuid; mid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT ((public.messaging_features() ->> 'enabled')::boolean AND (public.messaging_features() ->> 'allow_forward')::boolean) THEN
    RAISE EXCEPTION 'forwarding messages is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL OR NOT public.msg_is_participant(m.thread_id) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'a deleted message cannot be forwarded' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.msg_can_start(a, p_to) THEN
    RAISE EXCEPTION 'you cannot message this person' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT t.id INTO tid FROM public.message_threads t
  WHERE (SELECT count(*) FROM public.message_participants p WHERE p.thread_id = t.id) = 2
    AND EXISTS (SELECT 1 FROM public.message_participants p WHERE p.thread_id = t.id AND p.user_id = a)
    AND EXISTS (SELECT 1 FROM public.message_participants p WHERE p.thread_id = t.id AND p.user_id = p_to)
  ORDER BY t.last_message_at DESC LIMIT 1;
  IF tid IS NULL THEN
    INSERT INTO public.message_threads (subject, created_by)
    SELECT 'Fwd: ' || left(t2.subject, 190), a FROM public.message_threads t2 WHERE t2.id = m.thread_id RETURNING id INTO tid;
    INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  END IF;
  -- The forwarded copy is the original message of the new thread.
  INSERT INTO public.messages (thread_id, author_id, body, forwarded_from, is_original) VALUES (tid, a, m.body, m.id, true) RETURNING id INTO mid;
  INSERT INTO public.message_attachments (message_id, uploaded_by, original_name, ext, mime_type, size_bytes, sha256, storage_key)
  SELECT mid, a, original_name, ext, mime_type, size_bytes, sha256, storage_key FROM public.message_attachments WHERE message_id = m.id;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = tid;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = tid AND user_id = a;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p_to, 'in_app', 'message_received', t.subject, left(btrim(m.body), 140), '/messages/' || tid::text
  FROM public.message_threads t WHERE t.id = tid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('message_forwarded', 'message', m.id::text, jsonb_build_object('to_thread', tid), a);
  RETURN tid;
END $$;

-- Read state: the thread stamp stays, and every message of the thread not written by me is stamped per message.
CREATE OR REPLACE FUNCTION msg_mark_read(p_thread uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  IF a IS NOT NULL AND public.messaging_open() AND public.msg_is_participant(p_thread) THEN
    INSERT INTO public.message_reads (message_id, user_id)
    SELECT m.id, a FROM public.messages m WHERE m.thread_id = p_thread AND m.author_id <> a
    ON CONFLICT (message_id, user_id) DO NOTHING;
  END IF;
END $$;

-- One message read (the web stamps the messages it shows).
CREATE OR REPLACE FUNCTION msg_mark_message_read(p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid;
BEGIN
  SELECT thread_id INTO tid FROM public.messages WHERE id = p_message;
  IF a IS NULL OR tid IS NULL OR NOT public.msg_is_participant(tid) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.message_reads (message_id, user_id) VALUES (p_message, a) ON CONFLICT DO NOTHING;
END $$;

-- Download door: participant only, audited; the scan quarantine is enforced by the storage layer itself.
CREATE OR REPLACE FUNCTION msg_attachment_open(p_attachment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.message_attachments%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.message_attachments WHERE id = p_attachment;
  IF r.id IS NULL OR r.message_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.id = r.message_id AND public.msg_is_participant(m.thread_id)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The attachment does not exist or is not visible to you.')); END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('message_attachment_download', 'message_attachment', r.id::text,
    jsonb_build_object('message_id', r.message_id, 'original_name', r.original_name, 'size_bytes', r.size_bytes, 'sha256', r.sha256), a);
  RETURN jsonb_build_object('storage_key', r.storage_key, 'original_name', r.original_name, 'mime_type', r.mime_type, 'size_bytes', r.size_bytes);
END $$;

-- The append-only wall becomes a guarded wall: only the msg_* doors (and seeding) may change a message row.
CREATE OR REPLACE FUNCTION messages_guarded_write() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- door rule: only the owner of the msg_* doors (SECURITY DEFINER, so current_user is the definer role) or seeding; a plain session setting cannot open the wall
  IF app_is_seeding() OR current_user IN ('pmis_definer', 'sham_definer') THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  RAISE EXCEPTION 'messages change only through the msg_* doors (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER messages_append_only ON public.messages;
CREATE TRIGGER messages_guarded_write BEFORE UPDATE OR DELETE ON public.messages FOR EACH ROW EXECUTE FUNCTION messages_guarded_write();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Row-level security: participants only, exactly as 0011
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;  ALTER TABLE public.message_attachments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.message_links ENABLE ROW LEVEL SECURITY;        ALTER TABLE public.message_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.message_versions ENABLE ROW LEVEL SECURITY;     ALTER TABLE public.message_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.message_reads ENABLE ROW LEVEL SECURITY;        ALTER TABLE public.message_reads FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_select ON public.message_attachments;
CREATE POLICY rls_select ON public.message_attachments FOR SELECT USING (
  app_is_seeding()
  OR (thread_id IS NOT NULL AND public.msg_is_participant(thread_id))
  OR (message_id IS NULL AND uploaded_by = app_actor())
  OR (message_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND public.msg_is_participant(m.thread_id))));
CREATE POLICY rls_select ON public.message_links FOR SELECT USING (
  app_is_seeding() OR EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND public.msg_is_participant(m.thread_id)));
CREATE POLICY rls_select ON public.message_versions FOR SELECT USING (
  app_is_seeding() OR EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND public.msg_is_participant(m.thread_id)));
CREATE POLICY rls_select ON public.message_reads FOR SELECT USING (
  app_is_seeding() OR user_id = app_actor()
  OR EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND public.msg_is_participant(m.thread_id)));
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['message_attachments','message_links','message_versions','message_reads'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
  END LOOP;
END $$;

-- message_received joins the mail catalogue (8059 pattern; nothing is mailed until an admin lists it in mail.notification_kinds).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''message_received''' IN def) = 0 THEN
    IF def !~ '\n\s*\]\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, '(\n\s*)\]\) WITH ORDINALITY', ',\1  ''message_received''\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Ownership and grants
-- ---------------------------------------------------------------------------------------------------------------------
GRANT DELETE ON public.message_attachments TO pmis_definer;  -- P-L11: the purge of stale unsent uploads (internal role)
GRANT SELECT, INSERT, UPDATE ON public.message_attachments, public.message_links, public.message_versions, public.message_reads TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['messaging_features()','messaging_open()','messaging_features_state()','admin_set_messaging_features(jsonb,text,integer)',
    'msg_can_start(uuid,uuid)','msg_attachment_register(jsonb)','msg_links_write(uuid,jsonb)','msg_link_require_view(text,integer)','msg_pending_purge()','msg_attachments_claim(uuid,uuid[])',
    'msg_start(uuid,text,text,uuid[],jsonb)','msg_reply(uuid,text,uuid[],jsonb)','msg_start(uuid,text,text,uuid[],uuid[],jsonb)','msg_reply(uuid,text,uuid[],uuid[],jsonb)',
    'msg_edit(uuid,text)','msg_delete(uuid)','msg_forward(uuid,uuid)',
    'msg_mark_read(uuid)','msg_mark_message_read(uuid)','msg_attachment_open(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['messaging_features()','messaging_open()','messaging_features_state()','admin_set_messaging_features(jsonb,text,integer)',
      'msg_can_start(uuid,uuid)','msg_attachment_register(jsonb)','msg_pending_purge()',
      'msg_start(uuid,text,text,uuid[],jsonb)','msg_reply(uuid,text,uuid[],jsonb)','msg_start(uuid,text,text,uuid[],uuid[],jsonb)','msg_reply(uuid,text,uuid[],uuid[],jsonb)',
      'msg_edit(uuid,text)','msg_delete(uuid)','msg_forward(uuid,uuid)',
      'msg_mark_read(uuid)','msg_mark_message_read(uuid)','msg_attachment_open(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
