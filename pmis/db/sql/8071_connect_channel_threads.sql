-- 8071_connect_channel_threads: channel threads in Connect (design docs/spec/connect-channel-threads.md, auto-adopted
-- 2026-12-10). Mirror: db/sql/8071_connect_channel_threads.sql (kept identical to
-- prisma/migrations/8071_connect_channel_threads/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 4256_chat_mentions_attachments / 8056_msg_open / 8067_msg_reactions /
-- 8068_msg_search / 8069_msg_pins. The design assumes a channel's flow already carries per-message threads; the base does
-- not have them, so this file makes the design's reading concrete: a channel thread IS a message_threads row linked to its
-- channel (parent_channel_id) and to the flow message it sprang from (root_message_id). That reading is forced by the
-- design itself: the follow state lives in message_thread_prefs, whose thread_id references message_threads, and the panel
-- pages with the existing thread read. No new table. Two deliberate deviations from the design text, both forced by 8069
-- landing first: (1) message_thread_prefs gains followed_at - the design's "a pref row with muted=false means following"
-- can no longer be said, because 8069's pinned_at would make a pinned-not-followed thread read as following; (2) the auto
-- follows write into the msg_channel_thread_start / msg_reply paths - the design's "msg_reply gains nothing" contradicted
-- its own follow_on_reply / follow_on_mention rules. Participation, RLS and channel admin rights INHERIT from the parent
-- channel through msg_is_participant / msg_channel_admin_of (CREATE OR REPLACE, behavior unchanged for ordinary threads);
-- archiving a channel cascades archived_at onto its threads so the existing archived checks keep working. Replies in a
-- channel thread keep msg_reply unchanged in shape and get no message_received notifications of their own (the design gives
-- that decision to the notifications surface); mentions resolve against the parent channel's members through msg_mentions,
-- so a mention in a channel thread still notifies. Everything new is OFF until connect.features.channel_threads is turned
-- on. Additive. No new permission key, role or grant. No data_reset_plan() change: no new table, and message_threads /
-- message_thread_prefs are already KEEP rows.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.channel_threads', '{"enabled": false}'::jsonb,
  'Connect channel threads (8071): the module switch, the three auto-follow switches, the flow reply marks and the panel page cap. Changed only through admin_set_connect_channel_threads.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_channel_threads ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_channel_threads_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_channel_threads_delete ON public.settings;
CREATE TRIGGER b_settings_connect_channel_threads BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.channel_threads') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_channel_threads_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.channel_threads' OR NEW.key = 'connect.features.channel_threads') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_channel_threads_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.channel_threads') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_channel_threads() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "follow_on_reply": true, "follow_on_start": true, "follow_on_mention": true, "show_reply_marks_in_flow": true, "max_thread_panel_messages": 200}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.channel_threads';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','follow_on_reply','follow_on_start','follow_on_mention','show_reply_marks_in_flow'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'max_thread_panel_messages') = 'number' AND (v ->> 'max_thread_panel_messages')::numeric BETWEEN 50 AND 1000 THEN
    out := jsonb_set(out, ARRAY['max_thread_panel_messages'], v -> 'max_thread_panel_messages'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_channel_threads_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_channel_threads() ->> 'enabled')::boolean;
END $$;

-- The settings page reads the value, who changed it, the etag and whether I may edit it (same shape as 8068/8069).
CREATE OR REPLACE FUNCTION public.connect_channel_threads_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.channel_threads';
  RETURN public.connect_channel_threads() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.channel_threads'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- The admin door. p_version is the etag precondition; p_reason is required (audited).
CREATE OR REPLACE FUNCTION public.admin_set_connect_channel_threads(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; cur jsonb; k text;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'not allowed to edit settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A settings patch must be an object.')); END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Give a reason for the settings change.')); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','follow_on_reply','follow_on_start','follow_on_mention','show_reply_marks_in_flow','max_thread_panel_messages')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown channel threads option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','follow_on_reply','follow_on_start','follow_on_mention','show_reply_marks_in_flow'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'max_thread_panel_messages' AND (jsonb_typeof(p_value -> 'max_thread_panel_messages') <> 'number'
      OR (p_value ->> 'max_thread_panel_messages')::int NOT BETWEEN 50 AND 1000) THEN
    PERFORM public.wfe_err1('/max_thread_panel_messages', 'invalid', 'The panel page size is 50 to 1000.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.channel_threads', '{"enabled": false}'::jsonb,
    'Connect channel threads (8071): the module switch, the three auto-follow switches, the flow reply marks and the panel page cap. Changed only through admin_set_connect_channel_threads.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.channel_threads';
  cur := public.connect_channel_threads();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.channel_threads') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The channel threads settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.channel_threads';
  PERFORM public.log_audit_write('connect_channel_threads_update', 'setting', 'connect.features.channel_threads', before, public.connect_channel_threads(), btrim(p_reason));
  RETURN public.connect_channel_threads_state();
END $$;

-- 2. The columns. A channel thread is a message_threads row: parent_channel_id links it to its channel, root_message_id to
-- the flow message it sprang from (one thread per flow message). kind stays 'channel': a channel thread behaves like its
-- channel and every existing kind check keeps working; the list read never shows it because it has no participant rows of
-- its own. followed_at on the pref row is the private per-person follow (like 8069's pinned_at).
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS parent_channel_id uuid REFERENCES public.message_threads (id) ON DELETE CASCADE;
ALTER TABLE public.message_threads ADD COLUMN IF NOT EXISTS root_message_id uuid REFERENCES public.messages (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS message_threads_parent_channel_idx ON public.message_threads (parent_channel_id) WHERE parent_channel_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS message_threads_root_message_uq ON public.message_threads (root_message_id) WHERE root_message_id IS NOT NULL;
ALTER TABLE public.message_thread_prefs ADD COLUMN IF NOT EXISTS followed_at timestamptz;

-- 3. Participation and admin rights inherit from the parent channel. Both helpers keep their exact behavior for ordinary
-- threads (parent_channel_id IS NULL); the RLS policies that call them (message_threads.rls_select, messages.rls_select)
-- then cover channel threads with no policy change. Both are SECURITY DEFINER and read under the definer (bypass RLS), so
-- the self-read of message_threads cannot recurse into the policies.
CREATE OR REPLACE FUNCTION public.msg_is_participant(p_thread uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
  SELECT EXISTS (SELECT 1 FROM public.message_participants WHERE thread_id = p_thread AND user_id = public.app_actor() AND left_at IS NULL)
     OR EXISTS (SELECT 1 FROM public.message_threads t
                JOIN public.message_participants p ON p.thread_id = t.parent_channel_id AND p.user_id = public.app_actor() AND p.left_at IS NULL
                WHERE t.id = p_thread AND t.parent_channel_id IS NOT NULL)
$function$;

CREATE OR REPLACE FUNCTION public.msg_channel_admin_of(p_thread uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
  SELECT public.channels_admin()
     OR EXISTS (SELECT 1 FROM public.message_threads t WHERE t.id = p_thread AND t.created_by = public.app_actor())
     OR EXISTS (SELECT 1 FROM public.message_threads t JOIN public.message_threads pc ON pc.id = t.parent_channel_id
                WHERE t.id = p_thread AND t.parent_channel_id IS NOT NULL AND pc.created_by = public.app_actor())
$function$;

-- Mentions resolve against the thread's own members, or the parent channel's members for a channel thread. For ordinary
-- threads coalesce(parent, thread) is the thread itself: the resolution is byte-for-byte the old one.
CREATE OR REPLACE FUNCTION public.msg_mentions(p_thread uuid, p_mentions uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
  SELECT coalesce(array_agg(x.id), ARRAY[]::uuid[])
  FROM (SELECT u.id FROM public.users u
        JOIN public.message_participants p ON p.user_id = u.id
          AND p.thread_id = coalesce((SELECT t.parent_channel_id FROM public.message_threads t WHERE t.id = p_thread), p_thread)
        WHERE u.id = ANY (p_mentions) AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
          AND u.id IS DISTINCT FROM public.app_actor() ORDER BY u.id LIMIT 20) x
$function$;

-- Archiving a channel cascades onto its threads, so the archived checks in msg_reply / msg_pin / msg_react keep working
-- unchanged; unarchiving clears them again. Everything else is the 2110 door, unchanged.
CREATE OR REPLACE FUNCTION public.msg_channel_archive(p_thread uuid, p_archived boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
DECLARE a uuid := public.app_actor(); f jsonb := public.channels_features(); t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'allow_archive')::boolean THEN RAISE EXCEPTION 'archiving channels is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind <> 'channel' THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) THEN RAISE EXCEPTION 'only the channel admin archives a channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.message_threads SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END WHERE id = p_thread;
  -- 8071: the channel's threads archive and unarchive with it.
  UPDATE public.message_threads SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END WHERE parent_channel_id = p_thread;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('channel_archive', 'message_thread', p_thread::text, jsonb_build_object('archived', p_archived), a);
END $function$;

-- 4. The doors.
-- Start the thread of a channel flow message (or open the one it already has) and optionally land the first reply. The
-- module switch must be on, the caller a member of the channel, the channel not archived, the root a real channel flow
-- message (not tombstoned, not a system line, not in a direct thread or a channel thread). Idempotent on the root: a
-- second start returns the existing thread and only lands the reply. follow_on_start records the starter's follow.
CREATE OR REPLACE FUNCTION public.msg_channel_thread_start(p_root uuid, p_body text DEFAULT NULL, p_mentions uuid[] DEFAULT NULL, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_channel_threads();
  m public.messages%ROWTYPE; c public.message_threads%ROWTYPE; tid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channel threads are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_root;
  IF m.id IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT * INTO c FROM public.message_threads WHERE id = m.thread_id;
  IF c.kind <> 'channel' OR c.parent_channel_id IS NOT NULL THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(c.id) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF c.archived_at IS NOT NULL THEN RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'a removed message cannot start a thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF m.system_kind IS NOT NULL THEN RAISE EXCEPTION 'a system message cannot start a thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT t.id INTO tid FROM public.message_threads t WHERE t.root_message_id = p_root;
  IF tid IS NULL THEN
    INSERT INTO public.message_threads (kind, subject, created_by, last_message_at, parent_channel_id, root_message_id)
    VALUES ('channel', left(btrim(m.body), 80), a, now(), c.id, m.id) RETURNING id INTO tid;
    IF (f ->> 'follow_on_start')::boolean THEN
      INSERT INTO public.message_thread_prefs (thread_id, user_id, followed_at) VALUES (tid, a, now())
      ON CONFLICT (thread_id, user_id) DO UPDATE SET followed_at = coalesce(message_thread_prefs.followed_at, now()), updated_at = now();
    END IF;
  END IF;
  IF p_body IS NOT NULL AND char_length(btrim(p_body)) >= 1 THEN
    PERFORM public.msg_reply(tid, p_body, p_mentions, p_attachments, p_links);
  END IF;
  RETURN tid;
END $$;

-- Follow or unfollow a channel thread by hand: the module switch must be on, the target a channel thread, the caller a
-- member of its channel. Follow stamps followed_at; unfollow clears it and leaves the rest of the pref row (mute, pins)
-- alone. Idempotent: following a followed thread only re-dates it, unfollowing an unfollowed thread is a no-op.
CREATE OR REPLACE FUNCTION public.msg_thread_follow(p_thread uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_channel_threads_open() THEN RAISE EXCEPTION 'channel threads are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_on IS NULL THEN RAISE EXCEPTION 'on is true or false' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.id IS NULL OR t.parent_channel_id IS NULL THEN RAISE EXCEPTION 'not a channel thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_on THEN
    INSERT INTO public.message_thread_prefs (thread_id, user_id, followed_at) VALUES (p_thread, a, now())
    ON CONFLICT (thread_id, user_id) DO UPDATE SET followed_at = now(), updated_at = now();
  ELSE
    UPDATE public.message_thread_prefs SET followed_at = NULL, updated_at = now() WHERE thread_id = p_thread AND user_id = a AND followed_at IS NOT NULL;
  END IF;
END $$;

-- A channel's thread roots with reply counts and last-reply time, newest activity first, paged by a '<last_message_at
-- ISO>|<thread id>' cursor (50 a page). p_filter is all | started (by me) | following. Reads stay allowed on an archived
-- channel; the module switch and channel membership refuse.
CREATE OR REPLACE FUNCTION public.msg_thread_roots(p_channel uuid, p_filter text DEFAULT 'all', p_cursor text DEFAULT NULL)
RETURNS TABLE (thread_id uuid, root_message_id uuid, subject text, reply_count bigint, last_reply_at timestamptz, started_by uuid, following boolean, next_cursor text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); c public.message_threads%ROWTYPE; c_ts timestamptz; c_id uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.connect_channel_threads_open() THEN RAISE EXCEPTION 'channel threads are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.message_threads WHERE id = p_channel;
  IF c.kind <> 'channel' OR c.parent_channel_id IS NOT NULL THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(p_channel) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_filter NOT IN ('all', 'started', 'following') THEN RAISE EXCEPTION 'unknown filter' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_cursor IS NOT NULL THEN
    BEGIN
      c_ts := split_part(p_cursor, '|', 1)::timestamptz; c_id := split_part(p_cursor, '|', 2)::uuid;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'bad cursor' USING ERRCODE = 'invalid_parameter_value';
    END;
    IF c_ts IS NULL OR c_id IS NULL THEN RAISE EXCEPTION 'bad cursor' USING ERRCODE = 'invalid_parameter_value'; END IF;
  END IF;
  RETURN QUERY
  WITH page AS (
    SELECT t.id AS thread_id, t.root_message_id, t.subject,
      (SELECT count(*) FROM public.messages r WHERE r.thread_id = t.id AND r.deleted_at IS NULL AND r.system_kind IS NULL) AS reply_count,
      t.last_message_at AS last_reply_at, t.created_by AS started_by,
      EXISTS (SELECT 1 FROM public.message_thread_prefs pr WHERE pr.thread_id = t.id AND pr.user_id = a AND pr.followed_at IS NOT NULL) AS following
    FROM public.message_threads t
    WHERE t.parent_channel_id = p_channel
      AND (p_filter = 'all'
        OR (p_filter = 'started' AND t.created_by = a)
        OR (p_filter = 'following' AND EXISTS (SELECT 1 FROM public.message_thread_prefs pr WHERE pr.thread_id = t.id AND pr.user_id = a AND pr.followed_at IS NOT NULL)))
      AND (c_ts IS NULL OR (t.last_message_at, t.id) < (c_ts, c_id))
    ORDER BY t.last_message_at DESC, t.id DESC
    LIMIT 51)
  SELECT p.thread_id, p.root_message_id, p.subject, p.reply_count, p.last_reply_at, p.started_by, p.following,
    CASE WHEN row_number() OVER (ORDER BY p.last_reply_at DESC, p.thread_id DESC) = 50 AND (SELECT count(*) FROM page) > 50
         THEN p.last_reply_at::text || '|' || p.thread_id::text END AS next_cursor
  FROM (SELECT * FROM page ORDER BY page.last_reply_at DESC, page.thread_id DESC LIMIT 50) p
  ORDER BY p.last_reply_at DESC, p.thread_id DESC;
END $$;

-- 5. msg_reply (8056 shape, unchanged except the marked block): the two auto-follows of the design. Only for a channel
-- thread, only while the module is on, each switch reading its own setting. An existing follow keeps its first
-- followed_at; the follow is never silently re-dated. The message_received fan-out below still reads the thread's own
-- participants, so a channel thread sends no reply notifications of its own (the notifications surface's decision);
-- mentions keep notifying through msg_mentions.
CREATE OR REPLACE FUNCTION public.msg_reply(p_thread uuid, p_body text, p_mentions uuid[], p_attachments uuid[], p_links jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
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
  -- 8071: the channel-thread auto-follows.
  IF t.parent_channel_id IS NOT NULL AND public.connect_channel_threads_open() THEN
    IF (public.connect_channel_threads() ->> 'follow_on_reply')::boolean THEN
      INSERT INTO public.message_thread_prefs (thread_id, user_id, followed_at) VALUES (p_thread, a, now())
      ON CONFLICT (thread_id, user_id) DO UPDATE SET followed_at = coalesce(message_thread_prefs.followed_at, now()), updated_at = now();
    END IF;
    IF (public.connect_channel_threads() ->> 'follow_on_mention')::boolean THEN
      INSERT INTO public.message_thread_prefs (thread_id, user_id, followed_at)
      SELECT p_thread, u, now() FROM unnest(public.msg_mentions(p_thread, p_mentions)) AS u
      ON CONFLICT (thread_id, user_id) DO UPDATE SET followed_at = coalesce(message_thread_prefs.followed_at, now()), updated_at = now();
    END IF;
  END IF;
  RETURN mid;
END $function$;

-- 6. EXECUTE on the doors, same shape as 2110/8056/8067/8068/8069. New functions lose the default PUBLIC execute (9403
-- canon); internal tables stay behind RLS. No OWNER TO: the creating role is the definer (CREATE OR REPLACE keeps owner
-- and grants, so the four helpers above keep the grants the base gave them). The definer roles get EXECUTE on the new
-- functions too: the hooked msg_reply (sham_definer-owned since 8056) calls connect_channel_threads_open from inside, and
-- a same-owner call is the only call the base pattern ever needed.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_channel_threads()', 'connect_channel_threads_open()', 'connect_channel_threads_state()',
    'admin_set_connect_channel_threads(jsonb,text,integer)', 'msg_channel_thread_start(uuid,text,uuid[],uuid[],jsonb)',
    'msg_thread_roots(uuid,text,text)', 'msg_thread_follow(uuid,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_channel_threads() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_channel_threads_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_channel_threads_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_channel_threads(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_channel_thread_start(uuid, text, uuid[], uuid[], jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_thread_roots(uuid, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_thread_follow(uuid, boolean) TO pmis_app;
  END IF;
  FOREACH f IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_channel_threads() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_channel_threads_open() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_channel_threads_state() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_set_connect_channel_threads(jsonb, text, integer) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_channel_thread_start(uuid, text, uuid[], uuid[], jsonb) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_thread_roots(uuid, text, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_thread_follow(uuid, boolean) TO %I', f);
    END IF;
  END LOOP;
END $$;
