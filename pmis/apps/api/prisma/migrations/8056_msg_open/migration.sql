-- 8056_msg_open (follower of 2100_msg_open / 2110_msg_channels, PRs #1920 / #2230, and of 4256_chat_mentions_attachments).
--
-- The base owns the messaging tables (message_attachments with uploaded_by + thread_id, message_links, message_versions, message_reads),
-- messages.edited_at / deleted_at, the settings door and the 1:1 / channel doors. This file adds only what it lacks, all as CREATE OR
-- REPLACE with the base signatures, so every feature of both sides stays:
--   * actor checks on the two flag readers messaging_features() and messaging_open();
--   * P-L11: a cap on one person's unsent uploads (25 MB, 20 files), a link target the sender may view (msg_link_require_view), and the
--     purge of stale unsent uploads (msg_pending_purge);
--   * the 6-arg msg_start and 5-arg msg_reply (FT-10 mentions + attachments + record links in one send, #2003), written over the base
--     doors, the reply one with the base's channel rules (archived channel, muted members, members who left);
--   * the select policy of message_attachments, which also lets a thread's participants see a staged file of that thread.
-- No new table. The follower runs after 2100 / 2110 / 4256 in the number order.

CREATE OR REPLACE FUNCTION messaging_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  b  CONSTANT text[] := ARRAY['enabled','allow_edit','allow_delete','allow_forward','allow_record_links','show_read_state'];
  d  CONSTANT jsonb := '{"enabled": false, "allow_edit": true, "edit_window_minutes": 15, "allow_delete": true, "delete_window_minutes": 60,
    "allow_forward": true, "max_body_length": 5000, "max_attachments_per_message": 5, "max_attachment_size_mb": 25,
    "allowed_attachment_types": ["pdf","png","jpg","jpeg","webp","gif","docx","xlsx","pptx","txt"],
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


-- Staged files carry a thread when they are uploaded for one (the base table has the column; this is a no-op there).
ALTER TABLE public.message_attachments ADD COLUMN IF NOT EXISTS thread_id UUID REFERENCES public.message_threads(id) ON DELETE CASCADE;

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
-- A label-only chip is the sender's own text: the live key is optional, so the 2100 checks that forced
-- site_id / register_key are relaxed to the cross-field shape only.
ALTER TABLE public.message_links DROP CONSTRAINT IF EXISTS message_links_check;
ALTER TABLE public.message_links DROP CONSTRAINT IF EXISTS message_links_check1;
ALTER TABLE public.message_links DROP CONSTRAINT IF EXISTS message_links_check2;
ALTER TABLE public.message_links ADD CONSTRAINT message_links_shape CHECK (
  (link_kind <> 'site' OR (register_key IS NULL AND entity_id IS NULL))
  AND (link_kind <> 'register' OR (site_id IS NULL AND entity_id IS NULL))
  AND (link_kind <> 'record' OR (register_key IS NOT NULL AND entity_id IS NOT NULL AND site_id IS NULL)));

-- Claiming refuses a file that is not the sender's unsent upload, so no door can silently drop or re-send one.
CREATE OR REPLACE FUNCTION msg_attachments_claim(p_message uuid, p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF p_ids IS NULL OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN; END IF;
  IF (SELECT count(*) FROM public.message_attachments WHERE id = ANY (p_ids) AND uploaded_by = a AND message_id IS NULL)
     <> (SELECT count(DISTINCT x) FROM unnest(p_ids) AS x) THEN
    RAISE EXCEPTION 'an attachment is not yours or was already sent' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.message_attachments SET message_id = p_message
   WHERE id = ANY (p_ids) AND uploaded_by = a AND message_id IS NULL;
END $$;

CREATE OR REPLACE FUNCTION msg_links_write(p_message uuid, p_links jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f jsonb := public.messaging_features(); e jsonb; n int := 0; lbl text; sid uuid; rkey text; eid text; rreg int;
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
        IF eid ~ '^[0-9a-fA-F-]{36}$' THEN
          SELECT r.region_id INTO rreg FROM public.register_records r WHERE r.register_key = rkey AND r.entity_id = eid::uuid ORDER BY r.created_at DESC LIMIT 1;
          IF FOUND THEN PERFORM public.msg_link_require_view(public.reg_module(rkey), rreg); END IF;
        END IF;
        INSERT INTO public.message_links (message_id, position, link_kind, register_key, entity_id, label) VALUES (p_message, n, 'record', rkey, eid, lbl);
      ELSE
        RAISE EXCEPTION 'unknown message link kind' USING ERRCODE = 'check_violation';
    END CASE;
  END LOOP;
END $$;

-- FT-10 union doors (#2003): mentions, attachments and record links in one send. They sit beside the base doors (other argument lists),
-- repeat their checks, and add the mentions. The reply one keeps the channel rules of 2110: an archived channel is read only, members who
-- left or muted the thread get no notification.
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
  IF p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0
     AND (SELECT count(*) FROM public.message_attachments WHERE id = ANY (p_attachments) AND uploaded_by = a AND message_id IS NULL) <> array_length(p_attachments, 1) THEN
    RAISE EXCEPTION 'an attachment is not yours or was already sent' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_threads (subject, created_by) VALUES (btrim(p_subject), a) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  ment := public.msg_mentions(tid, p_mentions);
  INSERT INTO public.messages (thread_id, author_id, body, is_original, mention_user_ids)
  VALUES (tid, a, p_body, true, ment) RETURNING id INTO mid;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  -- The message itself lands before its mention notification, so a newest-first read shows the mention (the 4256-era order; 8072 gate).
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
DECLARE a uuid := public.app_actor(); mid uuid; subj text; t public.message_threads%ROWTYPE; ment uuid[];
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'check_violation'; END IF;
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
  -- The message itself lands before its mention notification, so a newest-first read shows the mention (the 4256-era order; 8072 gate).
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', subj, left(btrim(p_body), 140), '/messages/' || p_thread::text
  FROM public.message_participants p
  WHERE p.thread_id = p_thread AND p.user_id <> a AND p.left_at IS NULL
    AND NOT (p.user_id = ANY(coalesce(ment, '{}'::uuid[])))
    AND NOT EXISTS (SELECT 1 FROM public.message_thread_prefs pr
                    WHERE pr.thread_id = p_thread AND pr.user_id = p.user_id
                      AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()));
  PERFORM public.msg_notify_mentions(p_thread, p_body, p_mentions);
  RETURN mid;
END $$;

-- The select policy of the staged files: also visible to the participants of the thread a file is staged for (FT-10).
DROP POLICY IF EXISTS rls_select ON public.message_attachments;
CREATE POLICY rls_select ON public.message_attachments FOR SELECT USING (
  app_is_seeding()
  OR (thread_id IS NOT NULL AND public.msg_is_participant(thread_id))
  OR (message_id IS NULL AND uploaded_by = app_actor())
  OR (message_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND public.msg_is_participant(m.thread_id))));

GRANT DELETE ON public.message_attachments TO pmis_definer;  -- P-L11: the purge of stale unsent uploads (internal role)

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['messaging_features()','messaging_open()','msg_attachment_register(jsonb)','msg_links_write(uuid,jsonb)','msg_link_require_view(text,integer)','msg_pending_purge()',
    'msg_start(uuid,text,text,uuid[],uuid[],jsonb)','msg_reply(uuid,text,uuid[],uuid[],jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['messaging_features()','messaging_open()','msg_attachment_register(jsonb)','msg_pending_purge()',
      'msg_start(uuid,text,text,uuid[],uuid[],jsonb)','msg_reply(uuid,text,uuid[],uuid[],jsonb)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- message_received joins the mail catalogue (2120 pattern; nothing is mailed until an admin lists it in mail.notification_kinds).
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
