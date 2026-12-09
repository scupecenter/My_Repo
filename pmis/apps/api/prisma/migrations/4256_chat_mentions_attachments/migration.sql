-- 4256_chat_mentions_attachments (FT-10, contract 0.15.4256): @mentions and file attachments in Connect Chat (1:1 threads).
--
-- @mentions reuse the comment machinery (common/mentions.ts, resolveMentions): `@1234` employee-ID tokens in the text plus explicit ids,
-- resolved to the thread's participants only, stored on the message row, and notified with the existing kind 'mention' and a link to the
-- thread. Voice notes are NOT built here: open PR #2003 (MSG-1 GAP-1, voice notes in Connect > Chat) already covers them.
-- Attachments reuse the object store (StorageService.store.put, which scans with clamd before storing) and the magic-bytes sniff: the
-- sniff allowlist has no audio format, so a voice file cannot arrive as a generic attachment either. An attachment is uploaded first
-- (msg_attach_upload), then linked to the message atomically inside msg_start / msg_reply, so a message never points at a missing file.
-- Messages stay append-only: the old 3-arg msg_start / 2-arg msg_reply stay as wrappers, so the db-security cases (60_messages) and any
-- other caller keep working unchanged. Additive. SAFE TO REPEAT.

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS mention_user_ids uuid[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.messages.mention_user_ids IS 'FT-10: the participants this message mentions (@1234 tokens in the body plus explicit ids, resolved at send time; only participants are kept).';

CREATE TABLE IF NOT EXISTS public.message_attachments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id     UUID REFERENCES public.message_threads(id) ON DELETE CASCADE,
  message_id    UUID REFERENCES public.messages(id) ON DELETE CASCADE,
  uploaded_by   UUID NOT NULL REFERENCES public.users(id),
  storage_key   TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  ext           TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256        TEXT NOT NULL,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.message_attachments IS 'FT-10: files attached to a chat message. thread_id and message_id are null from upload until the message is sent (the client uploads first, then sends with attachment_ids; a first message has no thread yet). A staged row is visible to nobody until it is linked.';
CREATE INDEX IF NOT EXISTS message_attachments_thread_idx ON public.message_attachments (thread_id, created_at);
CREATE INDEX IF NOT EXISTS message_attachments_message_idx ON public.message_attachments (message_id);
ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_attachments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.message_attachments;
CREATE POLICY rls_select ON public.message_attachments FOR SELECT USING (public.app_is_seeding() OR public.msg_is_participant(thread_id));

-- The mentions of a message: participants only, active, never the author, at most 20. Silent about anyone else.
CREATE OR REPLACE FUNCTION public.msg_mentions(p_thread uuid, p_mentions uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(x.id), ARRAY[]::uuid[])
  FROM (SELECT u.id FROM public.users u JOIN public.message_participants p ON p.thread_id = p_thread AND p.user_id = u.id
        WHERE u.id = ANY (p_mentions) AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
          AND u.id IS DISTINCT FROM public.app_actor() ORDER BY u.id LIMIT 20) x
$$;

-- Notify the mentioned participants of a message in a thread (kind 'mention', link to the thread).
CREATE OR REPLACE FUNCTION public.msg_notify_mentions(p_thread uuid, p_body text, p_mentions uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m uuid;
BEGIN
  -- grant-gate: internal definer-to-definer helper. Reached only from msg_start / msg_reply, which check the participant; revoked from pmis_app below.
  FOR m IN SELECT unnest(public.msg_mentions(p_thread, p_mentions)) LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    VALUES (m, 'in_app', 'mention', 'You were mentioned', left(p_body, 200), NULL, '/messages/' || p_thread::text);
  END LOOP;
END $$;

-- Upload a file for a thread (the bytes are already stored by the service; this only records the row). A thread id stages the file for
-- that thread (the caller must be a participant); a null thread stages it for the first message of a thread not yet started.
CREATE OR REPLACE FUNCTION public.msg_attach_upload(p_thread uuid, p_storage_key text, p_original_name text, p_mime text, p_ext text, p_size int, p_sha text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); id uuid;
BEGIN
  IF a IS NULL OR (p_thread IS NOT NULL AND NOT public.msg_is_participant(p_thread)) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.message_attachments (thread_id, uploaded_by, storage_key, original_name, mime_type, ext, size_bytes, sha256)
  VALUES (p_thread, a, p_storage_key, p_original_name, p_mime, p_ext, p_size, p_sha) RETURNING message_attachments.id INTO id;
  RETURN id;
END $$;

-- Link the caller's own not-yet-linked attachments to a message, inside msg_start / msg_reply: staged rows (no thread yet) and rows
-- staged for this thread, never anyone else's and never another thread's.
CREATE OR REPLACE FUNCTION public.msg_attach_link(p_thread uuid, p_message uuid, p_attachments uuid[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.message_attachments SET message_id = p_message, thread_id = p_thread
  WHERE message_id IS NULL AND uploaded_by = public.app_actor() AND id = ANY (p_attachments)
    AND (thread_id IS NULL OR thread_id = p_thread)
$$;

CREATE OR REPLACE FUNCTION public.msg_start(p_to uuid, p_subject text, p_body text, p_mentions uuid[], p_attachments uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid; mid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_can_start(a, p_to) THEN
    RAISE EXCEPTION 'you can message your direct manager and the people who report to you' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.message_threads (subject, created_by) VALUES (btrim(p_subject), a) RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at) VALUES (tid, a, now()), (tid, p_to, NULL);
  INSERT INTO public.messages (thread_id, author_id, body, is_original, mention_user_ids)
  VALUES (tid, a, p_body, true, public.msg_mentions(tid, p_mentions)) RETURNING id INTO mid;
  PERFORM public.msg_attach_link(tid, mid, p_attachments);
  PERFORM public.msg_notify_mentions(tid, p_body, p_mentions);
  RETURN tid;
END $$;

CREATE OR REPLACE FUNCTION public.msg_start(p_to uuid, p_subject text, p_body text, p_mentions uuid[]) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.msg_start(p_to, p_subject, p_body, p_mentions, ARRAY[]::uuid[])
$$;

CREATE OR REPLACE FUNCTION public.msg_start(p_to uuid, p_subject text, p_body text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.msg_start(p_to, p_subject, p_body, ARRAY[]::uuid[], ARRAY[]::uuid[])
$$;

CREATE OR REPLACE FUNCTION public.msg_reply(p_thread uuid, p_body text, p_mentions uuid[], p_attachments uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.messages (thread_id, author_id, body, mention_user_ids)
  VALUES (p_thread, a, p_body, public.msg_mentions(p_thread, p_mentions)) RETURNING id INTO mid;
  PERFORM public.msg_attach_link(p_thread, mid, p_attachments);
  PERFORM public.msg_notify_mentions(p_thread, p_body, p_mentions);
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  RETURN mid;
END $$;

CREATE OR REPLACE FUNCTION public.msg_reply(p_thread uuid, p_body text, p_mentions uuid[]) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.msg_reply(p_thread, p_body, p_mentions, ARRAY[]::uuid[])
$$;

CREATE OR REPLACE FUNCTION public.msg_reply(p_thread uuid, p_body text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.msg_reply(p_thread, p_body, ARRAY[]::uuid[], ARRAY[]::uuid[])
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['msg_mentions(uuid,uuid[])', 'msg_notify_mentions(uuid,text,uuid[])', 'msg_attach_upload(uuid,text,text,text,text,int,text)',
    'msg_attach_link(uuid,uuid,uuid[])', 'msg_start(uuid,text,text,uuid[],uuid[])', 'msg_start(uuid,text,text,uuid[])',
    'msg_reply(uuid,text,uuid[],uuid[])', 'msg_reply(uuid,text,uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- msg_notify_mentions (notification text chosen by the caller, no caller check) and msg_attach_link (links to any message id) are
    -- reached only from msg_start / msg_reply, definer to definer, which check the participant: the app role does not get them.
    FOREACH f IN ARRAY ARRAY['msg_mentions(uuid,uuid[])', 'msg_attach_upload(uuid,text,text,text,text,int,text)',
      'msg_start(uuid,text,text,uuid[],uuid[])', 'msg_start(uuid,text,text,uuid[])',
      'msg_reply(uuid,text,uuid[],uuid[])', 'msg_reply(uuid,text,uuid[])'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    REVOKE ALL ON FUNCTION msg_notify_mentions(uuid, text, uuid[]), msg_attach_link(uuid, uuid, uuid[]) FROM pmis_app;
  END IF;
END $$;

-- The definer functions above write the new table, so its owner role needs the table rights (like every other definer table).
GRANT SELECT, INSERT, UPDATE ON public.message_attachments TO pmis_definer;

-- Data reset coverage (0152): chat attachments belong with the messages they are linked to (KEEP).
DO $$
DECLARE def text; marker text := '''message_participants'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_attachments' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no message_participants row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''message_attachments'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.message_attachments TO pmis_reset_owner;
