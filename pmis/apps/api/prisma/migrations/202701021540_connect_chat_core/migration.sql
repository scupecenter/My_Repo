-- 202701021540_connect_chat_core: delivery receipts, typing, quoted replies,
-- broadcast channels (admins only), offline-send dedupe and attachment
-- forwarding between conversations. Additive, safe to repeat.
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS is_broadcast boolean NOT NULL DEFAULT false;
ALTER TABLE public.message_participants ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;
UPDATE public.message_participants p SET is_admin = true
  FROM public.message_threads t WHERE t.id = p.thread_id AND t.created_by = p.user_id AND NOT p.is_admin;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS quoted_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS client_message_id text;
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_dedupe_uidx
  ON public.messages (thread_id, author_id, client_message_id) WHERE client_message_id IS NOT NULL;

-- Attachment forwarding reuses the stored object: storage_key is no longer unique.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = rel.relnamespace
    WHERE n.nspname = 'public' AND rel.relname = 'message_attachments' AND con.contype = 'u'
      AND pg_get_constraintdef(con.oid) LIKE '%storage_key%'
  LOOP EXECUTE format('ALTER TABLE public.message_attachments DROP CONSTRAINT %I', c.conname); END LOOP;
END $$;
DROP INDEX IF EXISTS public.message_attachments_storage_key_key;
CREATE INDEX IF NOT EXISTS message_attachments_storage_key_idx ON public.message_attachments (storage_key);

CREATE TABLE IF NOT EXISTS public.message_deliveries (
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  delivered_at timestamptz,
  read_at timestamptz,
  PRIMARY KEY (message_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.message_typing (
  thread_id uuid NOT NULL REFERENCES public.message_threads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, user_id)
);
ALTER TABLE public.message_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE public.message_typing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_typing FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.message_deliveries;
CREATE POLICY rls_select ON public.message_deliveries FOR SELECT
  USING (public.app_is_seeding() OR EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND public.msg_is_participant(m.thread_id)));
DROP POLICY IF EXISTS rls_seed_write ON public.message_deliveries;
CREATE POLICY rls_seed_write ON public.message_deliveries FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
DROP POLICY IF EXISTS rls_select ON public.message_typing;
CREATE POLICY rls_select ON public.message_typing FOR SELECT
  USING (public.app_is_seeding() OR public.msg_is_participant(thread_id));
DROP POLICY IF EXISTS rls_seed_write ON public.message_typing;
CREATE POLICY rls_seed_write ON public.message_typing FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_deliveries, public.message_typing TO sham_definer;

-- Every new message gets a delivery row per other participant (sent state).
CREATE OR REPLACE FUNCTION public.msg_delivery_seed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.message_deliveries (message_id, user_id)
  SELECT NEW.id, p.user_id FROM public.message_participants p
  WHERE p.thread_id = NEW.thread_id AND p.user_id <> NEW.author_id AND p.left_at IS NULL
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS messages_delivery_seed ON public.messages;
CREATE TRIGGER messages_delivery_seed AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.msg_delivery_seed();

-- Broadcast channels: only admins (participant is_admin, creator, or the
-- channels.administer permission via channels_admin()) may post. Enforced
-- on the table so every reply path obeys it.
CREATE OR REPLACE FUNCTION public.msg_broadcast_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.message_threads%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.message_threads WHERE id = NEW.thread_id;
  IF t.is_broadcast AND NEW.system_kind IS NULL
     AND NOT public.channels_admin()
     AND t.created_by <> NEW.author_id
     AND NOT EXISTS (SELECT 1 FROM public.message_participants p
                     WHERE p.thread_id = NEW.thread_id AND p.user_id = NEW.author_id AND p.is_admin AND p.left_at IS NULL) THEN
    RAISE EXCEPTION 'only channel admins post in a broadcast channel' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS messages_broadcast_guard ON public.messages;
CREATE TRIGGER messages_broadcast_guard BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.msg_broadcast_guard();

-- Stamp delivered (and optionally read) for every message in the thread
-- not authored by the caller. Called when a device receives/opens it.
CREATE OR REPLACE FUNCTION public.msg_mark_delivered(p_thread uuid, p_read boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.message_deliveries (message_id, user_id, delivered_at, read_at)
  SELECT m.id, a, now(), CASE WHEN p_read THEN now() END FROM public.messages m
  WHERE m.thread_id = p_thread AND m.author_id <> a
  ON CONFLICT (message_id, user_id) DO UPDATE
    SET delivered_at = coalesce(public.message_deliveries.delivered_at, now()),
        read_at = CASE WHEN p_read THEN coalesce(public.message_deliveries.read_at, now()) ELSE public.message_deliveries.read_at END;
END $$;

CREATE OR REPLACE FUNCTION public.msg_typing_set(p_thread uuid, p_typing boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_typing THEN
    INSERT INTO public.message_typing (thread_id, user_id, updated_at) VALUES (p_thread, a, now())
    ON CONFLICT (thread_id, user_id) DO UPDATE SET updated_at = now();
  ELSE
    DELETE FROM public.message_typing WHERE thread_id = p_thread AND user_id = a;
  END IF;
END $$;

-- Who is typing now (6-second freshness), never the caller.
CREATE OR REPLACE FUNCTION public.msg_typing_now(p_thread uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id::text, 'display_name', u.display_name,
    'employee_id', trim(u.employee_id)) ORDER BY u.display_name), '[]'::jsonb)
  FROM public.message_typing ty JOIN public.users u ON u.id = ty.user_id
  WHERE ty.thread_id = p_thread AND ty.user_id <> public.app_actor()
    AND ty.updated_at > now() - interval '6 seconds' AND public.msg_is_participant(p_thread)
$$;

-- Reply with quote + offline dedupe. Same notifications/claims as msg_reply;
-- a repeated client_message_id returns the first message, never a duplicate.
CREATE OR REPLACE FUNCTION public.msg_reply_core(p_thread uuid, p_body text, p_mentions uuid[] DEFAULT NULL,
  p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL, p_quoted uuid DEFAULT NULL,
  p_client_id text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid; subj text; t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_client_id IS NOT NULL THEN
    SELECT id INTO mid FROM public.messages
    WHERE thread_id = p_thread AND author_id = a AND client_message_id = p_client_id;
    IF mid IS NOT NULL THEN RETURN mid; END IF;
  END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'check_violation';
  END IF;
  IF p_quoted IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.messages q WHERE q.id = p_quoted
      AND q.thread_id IN (p_thread, coalesce(t.parent_channel_id, p_thread))) THEN
    RAISE EXCEPTION 'the quoted message is not in this conversation' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.messages (thread_id, author_id, body, mention_user_ids, quoted_message_id, client_message_id)
  VALUES (p_thread, a, p_body, coalesce(public.msg_mentions(p_thread, p_mentions), '{}'), p_quoted, p_client_id)
  RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread RETURNING subject INTO subj;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  DELETE FROM public.message_typing WHERE thread_id = p_thread AND user_id = a;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', subj, left(btrim(p_body), 140), '/messages/' || p_thread::text
  FROM public.message_participants p
  WHERE p.thread_id = p_thread AND p.user_id <> a AND p.left_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.message_thread_prefs pr
                    WHERE pr.thread_id = p_thread AND pr.user_id = p.user_id
                      AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()));
  PERFORM public.msg_notify_mentions(p_thread, p_body, p_mentions);
  RETURN mid;
END $$;

-- Start a broadcast channel: a channel where only admins post.
CREATE OR REPLACE FUNCTION public.msg_start_broadcast(p_members uuid[], p_subject text, p_body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE tid uuid;
BEGIN
  tid := public.msg_start_channel(p_members, p_subject, p_body, NULL, NULL, false);
  UPDATE public.message_threads SET is_broadcast = true WHERE id = tid;
  UPDATE public.message_participants SET is_admin = true WHERE thread_id = tid AND user_id = public.app_actor();
  RETURN tid;
END $$;

-- Promote/demote a channel admin (creator or channels.administer only).
CREATE OR REPLACE FUNCTION public.msg_channel_set_admin(p_thread uuid, p_user uuid, p_admin boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF a IS NULL OR t.id IS NULL OR (t.created_by <> a AND NOT public.channels_admin()) THEN
    RAISE EXCEPTION 'only the channel creator or an admin changes channel admins' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.message_participants SET is_admin = p_admin
  WHERE thread_id = p_thread AND user_id = p_user AND left_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'that person is not a member' USING ERRCODE = 'check_violation'; END IF;
END $$;

-- Forward one attachment into another conversation the caller takes part
-- in: a new message there carrying a new attachment row over the same
-- stored object (storage_key shared, no copy of the bytes).
CREATE OR REPLACE FUNCTION public.msg_forward_attachment(p_attachment uuid, p_to_thread uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); att public.message_attachments%ROWTYPE; mid uuid; subj text;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_to_thread) THEN
    RAISE EXCEPTION 'not a participant of the target conversation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO att FROM public.message_attachments WHERE id = p_attachment AND message_id IS NOT NULL;
  IF att.id IS NULL OR NOT public.msg_is_participant(att.thread_id) THEN
    RAISE EXCEPTION 'attachment not found' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.messages (thread_id, author_id, body, forwarded_from)
  VALUES (p_to_thread, a, att.original_name, att.message_id) RETURNING id INTO mid;
  INSERT INTO public.message_attachments (thread_id, message_id, uploaded_by, storage_key, original_name, mime_type, ext, size_bytes, sha256)
  VALUES (p_to_thread, mid, a, att.storage_key, att.original_name, att.mime_type, att.ext, att.size_bytes, att.sha256);
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_to_thread RETURNING subject INTO subj;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', subj, att.original_name, '/messages/' || p_to_thread::text
  FROM public.message_participants p WHERE p.thread_id = p_to_thread AND p.user_id <> a AND p.left_at IS NULL;
  RETURN mid;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['msg_mark_delivered(uuid,boolean)','msg_typing_set(uuid,boolean)','msg_typing_now(uuid)',
    'msg_reply_core(uuid,text,uuid[],uuid[],jsonb,uuid,text)','msg_start_broadcast(uuid[],text,text)',
    'msg_channel_set_admin(uuid,uuid,boolean)','msg_forward_attachment(uuid,uuid)',
    'msg_delivery_seed()','msg_broadcast_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.msg_mark_delivered(uuid, boolean), public.msg_typing_set(uuid, boolean),
      public.msg_typing_now(uuid), public.msg_reply_core(uuid, text, uuid[], uuid[], jsonb, uuid, text),
      public.msg_start_broadcast(uuid[], text, text), public.msg_channel_set_admin(uuid, uuid, boolean),
      public.msg_forward_attachment(uuid, uuid) TO sham_app;
  END IF;
END $$;
