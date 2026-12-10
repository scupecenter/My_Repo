-- 8057_msg_channels: group channels on the messaging store, step M2 of the 2026-12-02 communication program (owner decision of 2026-12-02).
-- Mirror: db/sql/8057_msg_channels.sql (kept identical to prisma/migrations/8057_msg_channels/migration.sql).
--
-- Additive. A channel is a message thread of kind 'channel' with 3+ participants; it reuses the messages store, the scan
-- quarantine, record links, edit/delete/forward, read state and the notification pipeline of 0011/8056 (no parallel store).
-- Everything new is OFF until the guarded setting channels.features is turned on (Settings > Connect > Channels); while it
-- is off, no channel can be created or changed and existing threads behave exactly as 8056 left them.
-- Membership: leaving or being removed ends access (msg_is_participant now requires left_at IS NULL); the messages a former
-- member saw stay in the record but are no longer readable by them. The creator and any holder of the approved
-- channels.admin grant administer membership, rename and archive; an archived channel is read-only.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('channels.features', '{"enabled": false}'::jsonb,
  'M2 (8057): group channels and their options. Changed only through admin_set_channels_features.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_channels_features ON public.settings;
DROP TRIGGER IF EXISTS b_settings_channels_features_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_channels_features_delete ON public.settings;
CREATE TRIGGER b_settings_channels_features BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'channels.features') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_channels_features_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'channels.features' OR NEW.key = 'channels.features') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_channels_features_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'channels.features') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.channels_features() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "max_members": 50, "member_add": "creator_admin", "allow_rename": true, "allow_archive": true}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT value INTO v FROM public.settings WHERE key = 'channels.features';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','allow_rename','allow_archive'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'max_members') = 'number' AND (v ->> 'max_members')::numeric BETWEEN 3 AND 500 THEN
    out := jsonb_set(out, ARRAY['max_members'], v -> 'max_members'); END IF;
  IF v ->> 'member_add' IN ('creator_admin', 'any_member') THEN out := jsonb_set(out, ARRAY['member_add'], to_jsonb(v ->> 'member_add')); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.channels_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT (public.channels_features() ->> 'enabled')::boolean);
END $$;

CREATE OR REPLACE FUNCTION public.channels_features_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'channels.features';
  RETURN public.channels_features() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('channels.features'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- The approved channels.admin grant (a System Admin always counts).
CREATE OR REPLACE FUNCTION public.channels_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(public.app_actor_is_admin('channels', 'administer'), false) OR public.app_actor_is_system_admin()
$$;

-- Writes the whole closed shape at once (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited).
CREATE OR REPLACE FUNCTION public.admin_set_channels_features(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the channel settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the channel options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','max_members','member_add','allow_rename','allow_archive')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown channel option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','allow_rename','allow_archive'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'max_members' AND (jsonb_typeof(p_value -> 'max_members') <> 'number' OR (p_value ->> 'max_members')::numeric NOT BETWEEN 3 AND 500) THEN
    PERFORM public.wfe_err1('/max_members', 'invalid', 'Between 3 and 500 people.');
  END IF;
  IF p_value ? 'member_add' AND p_value ->> 'member_add' NOT IN ('creator_admin', 'any_member') THEN
    PERFORM public.wfe_err1('/member_add', 'invalid', 'creator_admin or any_member.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('channels.features', '{"enabled": false}'::jsonb,
    'M2 (8057): group channels and their options. Changed only through admin_set_channels_features.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'channels.features';
  cur := public.channels_features();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('channels.features') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The channel settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'channels.features';
  PERFORM public.log_audit_write('channels_features_update', 'setting', 'channels.features', before, public.channels_features(), btrim(p_reason));
  RETURN public.channels_features_state();
END $$;

-- 2. Channels on the existing store.
ALTER TABLE public.message_threads ADD COLUMN kind text NOT NULL DEFAULT 'direct';
ALTER TABLE public.message_threads ADD COLUMN archived_at timestamptz;
ALTER TABLE public.message_threads DROP CONSTRAINT IF EXISTS message_threads_kind_check;
ALTER TABLE public.message_threads ADD CONSTRAINT message_threads_kind_check CHECK (kind IN ('direct', 'channel'));
ALTER TABLE public.message_participants ADD COLUMN added_by uuid;
ALTER TABLE public.message_participants ADD COLUMN left_at timestamptz;

-- 3. Per-person channel preferences (quiet per channel: mute, optionally until a time). Own rows only.
CREATE TABLE public.message_thread_prefs (
  thread_id uuid NOT NULL REFERENCES public.message_threads (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  muted boolean NOT NULL DEFAULT false,
  muted_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, user_id)
);
ALTER TABLE public.message_thread_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_thread_prefs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_thread_prefs FOR SELECT USING (public.app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_seed_write ON public.message_thread_prefs FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_thread_prefs TO pmis_definer;

-- 4. Leaving ends participation everywhere at once (every policy of 0011/8056 reads through this one function).
CREATE OR REPLACE FUNCTION public.msg_is_participant(p_thread uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.message_participants WHERE thread_id = p_thread AND user_id = public.app_actor() AND left_at IS NULL)
$$;

-- 5. Doors.
CREATE OR REPLACE FUNCTION public.msg_start_channel(p_members uuid[], p_subject text, p_body text, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.channels_features(); tid uuid; mid uuid; mem uuid; n int := 0;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_subject IS NULL OR char_length(btrim(p_subject)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'a channel needs a name' USING ERRCODE = 'check_violation'; END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) < 1 THEN
    RAISE EXCEPTION 'the message text is empty' USING ERRCODE = 'check_violation'; END IF;
  FOREACH mem IN ARRAY coalesce(p_members, '{}'::uuid[]) LOOP
    IF mem IS DISTINCT FROM a AND EXISTS (SELECT 1 FROM public.users WHERE id = mem AND status = 'active' AND NOT is_break_glass) THEN n := n + 1; END IF;
  END LOOP;
  IF n < 2 THEN RAISE EXCEPTION 'a channel needs at least two other people' USING ERRCODE = 'check_violation'; END IF;
  IF n + 1 > (f ->> 'max_members')::int THEN RAISE EXCEPTION 'the channel is over the member limit' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_threads (subject, created_by, kind) VALUES (btrim(p_subject), a, 'channel') RETURNING id INTO tid;
  INSERT INTO public.message_participants (thread_id, user_id, last_read_at, added_by) VALUES (tid, a, now(), a);
  INSERT INTO public.message_participants (thread_id, user_id, added_by)
  SELECT DISTINCT tid, u.m, a FROM unnest(coalesce(p_members, '{}'::uuid[])) AS u(m)
  WHERE u.m IS DISTINCT FROM a AND EXISTS (SELECT 1 FROM public.users x WHERE x.id = u.m AND x.status = 'active' AND NOT x.is_break_glass);
  INSERT INTO public.messages (thread_id, author_id, body, is_original) VALUES (tid, a, p_body, true) RETURNING id INTO mid;
  IF p_attachments IS NOT NULL AND coalesce(array_length(p_attachments, 1), 0) > 0
     AND (SELECT count(*) FROM public.message_attachments WHERE id = ANY (p_attachments) AND uploaded_by = a AND message_id IS NULL) <> array_length(p_attachments, 1) THEN
    RAISE EXCEPTION 'an attachment is not yours or was already sent' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.user_id, 'in_app', 'message_received', btrim(p_subject), left(btrim(p_body), 140), '/messages/' || tid::text
  FROM public.message_participants p WHERE p.thread_id = tid AND p.user_id <> a;
  RETURN tid;
END $$;

CREATE OR REPLACE FUNCTION public.msg_channel_admin_of(p_thread uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.channels_admin()
     OR EXISTS (SELECT 1 FROM public.message_threads t WHERE t.id = p_thread AND t.created_by = public.app_actor())
$$;

CREATE OR REPLACE FUNCTION public.msg_channel_add(p_thread uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.channels_features(); t public.message_threads%ROWTYPE; n int;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind <> 'channel' THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) AND f ->> 'member_add' <> 'any_member' THEN
    RAISE EXCEPTION 'only the channel admin adds people' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user AND status = 'active' AND NOT is_break_glass) THEN
    RAISE EXCEPTION 'that person cannot be added' USING ERRCODE = 'check_violation'; END IF;
  SELECT count(*) INTO n FROM public.message_participants WHERE thread_id = p_thread AND left_at IS NULL;
  IF NOT EXISTS (SELECT 1 FROM public.message_participants WHERE thread_id = p_thread AND user_id = p_user AND left_at IS NULL)
     AND n + 1 > (f ->> 'max_members')::int THEN
    RAISE EXCEPTION 'the channel is over the member limit' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_participants (thread_id, user_id, added_by) VALUES (p_thread, p_user, a)
  ON CONFLICT (thread_id, user_id) DO UPDATE SET left_at = NULL, added_by = a;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('channel_member_add', 'message_thread', p_thread::text, jsonb_build_object('user_id', p_user), a);
END $$;

CREATE OR REPLACE FUNCTION public.msg_channel_remove(p_thread uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.channels_open() THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind <> 'channel' THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) THEN RAISE EXCEPTION 'only the channel admin removes people' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_user = t.created_by THEN RAISE EXCEPTION 'the creator cannot be removed' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.message_participants SET left_at = now() WHERE thread_id = p_thread AND user_id = p_user AND left_at IS NULL;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('channel_member_remove', 'message_thread', p_thread::text, jsonb_build_object('user_id', p_user), a);
END $$;

CREATE OR REPLACE FUNCTION public.msg_leave_thread(p_thread uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.message_participants SET left_at = now() WHERE thread_id = p_thread AND user_id = a;
END $$;

CREATE OR REPLACE FUNCTION public.msg_channel_rename(p_thread uuid, p_subject text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.channels_features(); t public.message_threads%ROWTYPE; old text;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'allow_rename')::boolean THEN RAISE EXCEPTION 'renaming channels is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind <> 'channel' THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) THEN RAISE EXCEPTION 'only the channel admin renames a channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_subject IS NULL OR char_length(btrim(p_subject)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'a channel needs a name' USING ERRCODE = 'check_violation'; END IF;
  old := t.subject;
  UPDATE public.message_threads SET subject = btrim(p_subject) WHERE id = p_thread;
  PERFORM public.log_audit_write('channel_rename', 'message_thread', p_thread::text, to_jsonb(old), to_jsonb(btrim(p_subject)), 'channel rename');
END $$;

CREATE OR REPLACE FUNCTION public.msg_channel_archive(p_thread uuid, p_archived boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.channels_features(); t public.message_threads%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'channels are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'allow_archive')::boolean THEN RAISE EXCEPTION 'archiving channels is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.kind <> 'channel' THEN RAISE EXCEPTION 'not a channel' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_channel_admin_of(p_thread) THEN RAISE EXCEPTION 'only the channel admin archives a channel' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.message_threads SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END WHERE id = p_thread;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('channel_archive', 'message_thread', p_thread::text, jsonb_build_object('archived', p_archived), a);
END $$;

CREATE OR REPLACE FUNCTION public.msg_set_thread_pref(p_thread uuid, p_muted boolean, p_muted_until timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_muted_until IS NOT NULL AND p_muted_until <= now() THEN RAISE EXCEPTION 'the mute end is in the past' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.message_thread_prefs (thread_id, user_id, muted, muted_until) VALUES (p_thread, a, p_muted, p_muted_until)
  ON CONFLICT (thread_id, user_id) DO UPDATE SET muted = p_muted, muted_until = p_muted_until, updated_at = now();
END $$;

-- Replies: every other member of a channel is told (not only "the other person"), muted members are skipped,
-- an archived channel is read-only, and a former member cannot reply (msg_is_participant above).
DROP FUNCTION public.msg_reply(uuid, text, uuid[], jsonb);
CREATE FUNCTION public.msg_reply(p_thread uuid, p_body text, p_attachments uuid[] DEFAULT NULL, p_links jsonb DEFAULT NULL) RETURNS uuid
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
                      AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()));
  RETURN mid;
END $$;

-- 6. The approved permission key: channels.admin (administer), editable per role in Settings; granted to the System Admin profile.
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, 'channels', 'administer'::"PermissionAction"
FROM public.permission_profiles p WHERE p.code = 'system_admin'
ON CONFLICT DO NOTHING;

-- 7. EXECUTE on the messaging door, same shape as 0011/8056.
GRANT EXECUTE ON FUNCTION public.channels_features() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.channels_features_state() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.channels_open() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.channels_admin() TO pmis_app;
GRANT EXECUTE ON FUNCTION public.admin_set_channels_features(jsonb, text, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_start_channel(uuid[], text, text, uuid[], jsonb) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_channel_admin_of(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_channel_add(uuid, uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_channel_remove(uuid, uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_leave_thread(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_channel_rename(uuid, text) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_channel_archive(uuid, boolean) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_set_thread_pref(uuid, boolean, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_reply(uuid, text, uuid[], jsonb) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.msg_reply(uuid, text, uuid[], uuid[], jsonb) TO pmis_app;

-- The pre-8056 two-argument reply keeps working for the db-security cases (FT-10): it replies without attachments or links.
CREATE FUNCTION public.msg_reply(p_thread uuid, p_body text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.msg_reply(p_thread, p_body, NULL::uuid[], NULL::uuid[], NULL::jsonb)
$$;
GRANT EXECUTE ON FUNCTION public.msg_reply(uuid, text) TO pmis_app;

-- The API replies through the mention-aware shape (8056): one door now serves direct threads and channels.
-- The channel rules (archived is read-only, a muted member is skipped) and the open-messaging mention rule
-- (a mentioned participant is told by the mention, not by message_received) both hold here.
CREATE OR REPLACE FUNCTION public.msg_reply(p_thread uuid, p_body text, p_mentions uuid[], p_attachments uuid[], p_links jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); mid uuid; subj text; t public.message_threads%ROWTYPE; ment uuid[];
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
  ment := public.msg_mentions(p_thread, p_mentions);
  INSERT INTO public.messages (thread_id, author_id, body, mention_user_ids)
  VALUES (p_thread, a, p_body, ment) RETURNING id INTO mid;
  UPDATE public.message_threads SET last_message_at = now() WHERE id = p_thread RETURNING subject INTO subj;
  UPDATE public.message_participants SET last_read_at = now() WHERE thread_id = p_thread AND user_id = a;
  PERFORM public.msg_attachments_claim(mid, p_attachments);
  PERFORM public.msg_links_write(mid, p_links);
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

-- Data reset plan (house pattern 0370): message_thread_prefs are KEEP like their messages siblings (0011). Without a row in data_reset_plan() the
-- coverage guard of data_reset_core refuses any reset ("tables without a decision"). The stored function text is patched in place, idempotent;
-- the anchor must be found exactly once.
DO $$
DECLARE def text; anchor text := $q$'messages', 'message_threads', 'message_participants',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_thread_prefs' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'messages', 'message_threads', 'message_participants', 'message_thread_prefs',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.message_thread_prefs TO pmis_reset_owner;
  END IF;
END $$;
