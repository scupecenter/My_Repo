-- 8082_chat_mentions (FT-10, contract 0.15.4256): @mentions in Connect Chat 1:1 threads, on top of the M1 messaging migration 8080.
-- Mirror: db/sql/8082_chat_mentions.sql (kept identical to prisma/migrations/8082_chat_mentions/migration.sql).
--
-- @mentions reuse the comment machinery (common/mentions.ts, resolveMentions): `@1234` employee-ID tokens in the text plus explicit ids,
-- resolved to the thread's participants only, stored on the message row, and notified with the existing kind 'mention' and a link to the
-- thread. Voice notes are not here: open PR #2003 covers them. Attachments are not here either: message_attachments, the upload, the
-- link and the download belong to the M1 migration 8080 (one table, one set of functions).
-- The mentions are written by one extra door, msg_mentions_apply(message, mentions), which the API calls right after msg_start / msg_reply
-- in the same transaction. msg_start and msg_reply are NOT redefined here, so this migration cannot overwrite the channel logic that the
-- M2 migration 8081 puts in msg_reply. Additive. SAFE TO REPEAT.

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
DECLARE m uuid;
BEGIN
  FOR m IN SELECT unnest(public.msg_mentions(p_thread, p_mentions)) LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    VALUES (m, 'in_app', 'mention', 'You were mentioned', left(p_body, 200), NULL, '/messages/' || p_thread::text);
  END LOOP;
END $$;

-- Records the mentions of a message the caller has just sent: the author only, once (a message whose mentions are already set is left
-- alone), and only within a minute of sending. Returns the number of participants mentioned.
CREATE OR REPLACE FUNCTION public.msg_mentions_apply(p_message uuid, p_mentions uuid[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); m public.messages%ROWTYPE; ids uuid[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL OR m.author_id <> a OR NOT public.msg_is_participant(m.thread_id)
     OR m.created_at < clock_timestamp() - interval '1 minute' OR m.mention_user_ids <> '{}'::uuid[] THEN
    RAISE EXCEPTION 'not your message to mention from' USING ERRCODE = 'insufficient_privilege';
  END IF;
  ids := public.msg_mentions(m.thread_id, p_mentions);
  IF coalesce(array_length(ids, 1), 0) = 0 THEN RETURN 0; END IF;
  PERFORM set_config('app.msg_write', '1', true);
  UPDATE public.messages SET mention_user_ids = ids WHERE id = p_message;
  PERFORM set_config('app.msg_write', '', true);
  PERFORM public.msg_notify_mentions(m.thread_id, m.body, ids);
  RETURN array_length(ids, 1);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['msg_mentions(uuid,uuid[])', 'msg_notify_mentions(uuid,text,uuid[])', 'msg_mentions_apply(uuid,uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- msg_notify_mentions inserts notifications with caller-chosen text and has no caller check of its own: the app role does not get it.
    -- It is reached only from msg_mentions_apply (definer to definer), which checks that the caller is the author of the message.
    FOREACH f IN ARRAY ARRAY['msg_mentions(uuid,uuid[])', 'msg_mentions_apply(uuid,uuid[])'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
    REVOKE ALL ON FUNCTION msg_notify_mentions(uuid, text, uuid[]) FROM pmis_app;
  END IF;
END $$;
