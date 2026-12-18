-- 4256_chat_mentions_attachments (FT-10, contract 0.15.4256): @mentions and file attachments in Connect Chat.
--
-- Follower of 2100_msg_open / 2110_msg_channels (open messaging and channels, PRs #1920 / #2230): that base owns message_attachments
-- (uploaded_by, thread_id, storage_key UNIQUE), its row-level security, msg_start / msg_reply and the data-reset rows. This file only adds
-- what the base lacks: the mention column and its helpers, and the upload / link doors that stage a file for a thread. The doors that take
-- mentions, attachments and record links in one send are the 6-arg msg_start and 5-arg msg_reply of 8056.
--
-- @mentions reuse the comment machinery (common/mentions.ts, resolveMentions): `@1234` employee-ID tokens in the text plus explicit ids,
-- resolved to the thread's participants only, stored on the message row, and notified with the existing kind 'mention' and a link to the
-- thread. Voice notes are NOT built here: open PR #2003 (MSG-1 GAP-1) covers them. Attachments reuse the object store (the service scans
-- with clamd before storing) and the magic-bytes sniff. Additive. SAFE TO REPEAT.

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS mention_user_ids uuid[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.messages.mention_user_ids IS 'FT-10: the participants this message mentions (@1234 tokens in the body plus explicit ids, resolved at send time; only participants are kept).';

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
-- grant-gate: internal helper, called only by msg_start/msg_reply (actor-checked)
DECLARE m uuid;
BEGIN
  -- grant-gate: internal definer-to-definer helper. Reached only from msg_start / msg_reply, which check the participant; revoked from pmis_app below.
  FOR m IN SELECT unnest(public.msg_mentions(p_thread, p_mentions)) LOOP
    -- clock_timestamp(), not the transaction start: the mention notification is strictly newer than the message_received
    -- row the door inserted just before, so a newest-first list shows the mention (8072 gate; notification ids are random uuids).
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, created_at)
    VALUES (m, 'in_app', 'mention', 'You were mentioned', left(p_body, 200), NULL, '/messages/' || p_thread::text, clock_timestamp());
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
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['msg_mentions(uuid,uuid[])', 'msg_notify_mentions(uuid,text,uuid[])', 'msg_attach_upload(uuid,text,text,text,text,int,text)',
    'msg_attach_link(uuid,uuid,uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- msg_notify_mentions (notification text chosen by the caller, no caller check) and msg_attach_link (links to any message id) are
    -- reached only from msg_start / msg_reply, definer to definer, which check the participant: the app role does not get them.
    GRANT EXECUTE ON FUNCTION msg_mentions(uuid, uuid[]), msg_attach_upload(uuid, text, text, text, text, int, text) TO pmis_app;
    REVOKE ALL ON FUNCTION msg_notify_mentions(uuid, text, uuid[]), msg_attach_link(uuid, uuid, uuid[]) FROM sham_app, pmis_app;
  END IF;
END $$;
