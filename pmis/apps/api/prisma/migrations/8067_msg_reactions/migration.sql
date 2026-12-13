-- 8067_msg_reactions: emoji reactions in Connect (design docs/spec/connect-reactions.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8067_msg_reactions.sql (kept identical to prisma/migrations/8067_msg_reactions/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 4256_chat_mentions_attachments / 8056_msg_open (PRs #1920 / #2230, FT-10): the base
-- owns the messaging store, the guarded settings doors, msg_is_participant and the notification pipeline. This file adds reactions and
-- nothing else: the guarded setting messaging.reactions (Settings > Connect > Reactions), the message_reactions table (one emoji per
-- person per message, participant-only RLS like message_attachments), the doors msg_react / msg_unreact, and the author notification.
-- Everything new is OFF until messaging.reactions is turned on; while it is off, no reaction can be added and the thread read carries
-- none. Additive. No new permission key, role or grant.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('messaging.reactions', '{"enabled": false}'::jsonb,
  'Connect reactions (8067): the emoji set and options. Changed only through admin_set_messaging_reactions.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_messaging_reactions ON public.settings;
DROP TRIGGER IF EXISTS b_settings_messaging_reactions_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_messaging_reactions_delete ON public.settings;
CREATE TRIGGER b_settings_messaging_reactions BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'messaging.reactions') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_messaging_reactions_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'messaging.reactions' OR NEW.key = 'messaging.reactions') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_messaging_reactions_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'messaging.reactions') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.messaging_reactions() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "allowed_emojis": ["👍","❤️","😂","🎉","😮","😢","🙏"], "max_reactors_per_message": 20, "notify_author": true}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'messaging.reactions';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','notify_author'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'max_reactors_per_message') = 'number' AND (v ->> 'max_reactors_per_message')::numeric BETWEEN 1 AND 100 THEN
    out := jsonb_set(out, ARRAY['max_reactors_per_message'], v -> 'max_reactors_per_message'); END IF;
  IF jsonb_typeof(v -> 'allowed_emojis') = 'array' AND jsonb_array_length(v -> 'allowed_emojis') BETWEEN 1 AND 40
     AND (SELECT count(*) FROM jsonb_array_elements_text(v -> 'allowed_emojis') e(x) WHERE char_length(x) BETWEEN 1 AND 16)
         = jsonb_array_length(v -> 'allowed_emojis') THEN
    out := jsonb_set(out, ARRAY['allowed_emojis'], v -> 'allowed_emojis');
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.messaging_reactions_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.messaging_reactions() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.messaging_reactions_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'messaging.reactions';
  RETURN public.messaging_reactions() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('messaging.reactions'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- Writes the whole closed shape at once (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited).
CREATE OR REPLACE FUNCTION public.admin_set_messaging_reactions(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the reactions settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the reactions options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','allowed_emojis','max_reactors_per_message','notify_author')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown reactions option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','notify_author'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'max_reactors_per_message' AND (jsonb_typeof(p_value -> 'max_reactors_per_message') <> 'number' OR (p_value ->> 'max_reactors_per_message')::numeric NOT BETWEEN 1 AND 100) THEN
    PERFORM public.wfe_err1('/max_reactors_per_message', 'invalid', 'Between 1 and 100 people.');
  END IF;
  IF p_value ? 'allowed_emojis' AND (jsonb_typeof(p_value -> 'allowed_emojis') <> 'array'
     OR jsonb_array_length(p_value -> 'allowed_emojis') NOT BETWEEN 1 AND 40
     OR (SELECT count(*) FROM jsonb_array_elements_text(p_value -> 'allowed_emojis') e(x) WHERE char_length(x) BETWEEN 1 AND 16)
        <> jsonb_array_length(p_value -> 'allowed_emojis')) THEN
    PERFORM public.wfe_err1('/allowed_emojis', 'invalid', 'A list of 1 to 40 emojis.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('messaging.reactions', '{"enabled": false}'::jsonb,
    'Connect reactions (8067): the emoji set and options. Changed only through admin_set_messaging_reactions.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'messaging.reactions';
  cur := public.messaging_reactions();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('messaging.reactions') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The reactions settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'messaging.reactions';
  PERFORM public.log_audit_write('messaging_reactions_update', 'setting', 'messaging.reactions', before, public.messaging_reactions(), btrim(p_reason));
  RETURN public.messaging_reactions_state();
END $$;

-- 2. The reactions table. One emoji per person per message (choosing another replaces). Rows are readable by the thread's
-- participants (like message_attachments of 2100) and written only through the doors below.
CREATE TABLE public.message_reactions (
  message_id uuid NOT NULL REFERENCES public.messages (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
ALTER TABLE public.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_reactions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_reactions FOR SELECT USING (
  public.app_is_seeding()
  OR EXISTS (SELECT 1 FROM public.messages m JOIN public.message_participants p ON p.thread_id = m.thread_id
             WHERE m.id = message_reactions.message_id AND p.user_id = public.app_actor() AND p.left_at IS NULL));
CREATE POLICY rls_seed_write ON public.message_reactions FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_reactions TO pmis_definer;

-- 3. The doors.
-- React to a message: the module switch must be on, the caller a participant of the thread, the channel not archived, the message
-- not tombstoned, the emoji in the allowed set, and the per-message reactor cap not reached. One emoji per person: a different emoji
-- replaces the old one; the same one again is a no-op. The author is told (in-app, kind message_reaction), unless the author muted
-- the thread or notify_author is off.
CREATE OR REPLACE FUNCTION public.msg_react(p_message uuid, p_emoji text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.messaging_reactions();
  m public.messages%ROWTYPE; t public.message_threads%ROWTYPE; cur text; reactors int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'reactions are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(m.thread_id) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = m.thread_id;
  IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'a removed message cannot be reacted to' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_emoji IS NULL OR NOT (f -> 'allowed_emojis' ? p_emoji) THEN RAISE EXCEPTION 'this emoji is not allowed' USING ERRCODE = 'check_violation'; END IF;
  SELECT emoji INTO cur FROM public.message_reactions WHERE message_id = p_message AND user_id = a;
  IF cur = p_emoji THEN RETURN; END IF;
  IF cur IS NULL THEN
    SELECT count(*) INTO reactors FROM public.message_reactions WHERE message_id = p_message;
    IF reactors >= (f ->> 'max_reactors_per_message')::int THEN RAISE EXCEPTION 'the reactions of this message are full' USING ERRCODE = 'check_violation'; END IF;
  END IF;
  INSERT INTO public.message_reactions (message_id, user_id, emoji) VALUES (p_message, a, p_emoji)
  ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = p_emoji, created_at = now();
  IF (f ->> 'notify_author')::boolean AND m.author_id <> a
     AND NOT EXISTS (SELECT 1 FROM public.message_thread_prefs pr
                     WHERE pr.thread_id = m.thread_id AND pr.user_id = m.author_id
                       AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now())) THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (m.author_id, 'in_app', 'message_reaction', t.subject, p_emoji || ' ' || left(btrim(m.body), 140), '/messages/' || m.thread_id::text);
  END IF;
END $$;

-- Remove my reaction: always allowed for a participant (cleanup works while the module is off or the channel is archived). Idempotent.
CREATE OR REPLACE FUNCTION public.msg_unreact(p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); tid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT thread_id INTO tid FROM public.messages WHERE id = p_message;
  IF tid IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(tid) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.message_reactions WHERE message_id = p_message AND user_id = a;
END $$;

-- 4. EXECUTE on the doors, same shape as 2110/8056. New functions lose the default PUBLIC execute (9403 canon); internal tables stay
-- behind RLS. No OWNER TO: the creating role is the definer (CREATE OR REPLACE keeps owner and grants).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['messaging_reactions()', 'messaging_reactions_open()', 'messaging_reactions_state()',
    'admin_set_messaging_reactions(jsonb,text,integer)', 'msg_react(uuid,text)', 'msg_unreact(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.messaging_reactions() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.messaging_reactions_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.messaging_reactions_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_messaging_reactions(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_react(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_unreact(uuid) TO pmis_app;
  END IF;
END $$;

-- The reaction kind joins mail_kind_catalogue() (the 1070/9885 in-place pattern), so Settings can offer it for mail;
-- not recommended, nothing is mailed until an admin lists it.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''message_reaction''' IN def) = 0 THEN
    IF def !~ E'\n\s*\]\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\n\s*)\]\) WITH ORDINALITY', E',\1  ''message_reaction''\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

-- Data reset plan (house pattern 0370): message_reactions are KEEP like their messages siblings (0011/2110). Without a row in
-- data_reset_plan() the coverage guard of data_reset_core refuses any reset ("tables without a decision"). The stored function text
-- is patched in place, idempotent; the anchor must be found exactly once.
DO $$
DECLARE def text; anchor text := $q$'message_thread_prefs', 'message_attachments', 'message_links', 'message_versions', 'message_reads',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_reactions' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_thread_prefs', 'message_attachments', 'message_links', 'message_versions', 'message_reads', 'message_reactions',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.message_reactions TO pmis_reset_owner;
  END IF;
END $$;
