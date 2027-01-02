-- 202701021417_msg_notify_level (MSG-1 GAP-4): per-thread notification level, on the M2 table message_thread_prefs and its door msg_set_thread_pref (2110).
-- No new table, key or RLS: one column on the existing own-rows table, the door gets an optional 4th argument, and msg_reply skips a member who chose
-- "first_unread" while an unread message notice for the thread is still waiting. Default 'all' keeps today's behaviour. Quiet hours (DND) are NOT here:
-- they wait for the owner's decision (M7).
ALTER TABLE public.message_thread_prefs ADD COLUMN IF NOT EXISTS notify text NOT NULL DEFAULT 'all';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_thread_prefs_notify_chk') THEN
    ALTER TABLE public.message_thread_prefs ADD CONSTRAINT message_thread_prefs_notify_chk CHECK (notify IN ('all', 'first_unread'));
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.msg_set_thread_pref(uuid, boolean, timestamptz);
CREATE FUNCTION public.msg_set_thread_pref(p_thread uuid, p_muted boolean, p_muted_until timestamptz DEFAULT NULL, p_notify text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_muted_until IS NOT NULL AND p_muted_until <= now() THEN RAISE EXCEPTION 'the mute end is in the past' USING ERRCODE = 'check_violation'; END IF;
  IF p_notify IS NOT NULL AND p_notify NOT IN ('all', 'first_unread') THEN RAISE EXCEPTION 'unknown notification level' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_thread_prefs (thread_id, user_id, muted, muted_until, notify) VALUES (p_thread, a, p_muted, p_muted_until, coalesce(p_notify, 'all'))
  ON CONFLICT (thread_id, user_id) DO UPDATE SET muted = p_muted, muted_until = p_muted_until,
    notify = coalesce(p_notify, public.message_thread_prefs.notify), updated_at = now();
END $$;
GRANT EXECUTE ON FUNCTION public.msg_set_thread_pref(uuid, boolean, timestamptz, text) TO sham_app;

CREATE OR REPLACE FUNCTION public.msg_reply(p_thread uuid, p_body text, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid; subj text; t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF (p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0 AND NOT public.messaging_open())
     OR (p_links IS NOT NULL AND jsonb_array_length(coalesce(p_links, '[]'::jsonb)) > 0 AND NOT ((public.messaging_features() ->> 'enabled')::boolean AND (public.messaging_features() ->> 'allow_record_links')::boolean)) THEN
    RAISE EXCEPTION 'attachments and record links need open messaging' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.messages (thread_id, author_id, body) VALUES (p_thread, a, p_body) RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread RETURNING subject INTO subj;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', subj, left(btrim(p_body), 140), '/messages/' || p_thread::text
  FROM public.message_participants p
  WHERE p.thread_id = p_thread AND p.user_id <> a AND p.left_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.message_thread_prefs pr
                    WHERE pr.thread_id = p_thread AND pr.user_id = p.user_id
                      AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()))
    -- 2893: "first unread only": a member who chose it is told once, then not again until they have opened the thread
    AND NOT EXISTS (SELECT 1 FROM public.message_thread_prefs pr
                    WHERE pr.thread_id = p_thread AND pr.user_id = p.user_id AND pr.notify = 'first_unread'
                      AND EXISTS (SELECT 1 FROM public.notifications n
                                  WHERE n.user_id = p.user_id AND n.kind = 'message_received' AND n.link = '/messages/' || p_thread::text AND n.read_at IS NULL));
  RETURN mid;
END $$;
