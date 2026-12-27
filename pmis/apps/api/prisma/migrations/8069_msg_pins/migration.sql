-- 8069_msg_pins: pins in Connect (design docs/spec/connect-pins.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8069_msg_pins.sql (kept identical to prisma/migrations/8069_msg_pins/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 4256_chat_mentions_attachments / 8056_msg_open / 8067_msg_reactions /
-- 8068_msg_search: the base owns the messaging store, the guarded settings doors, msg_is_participant, msg_channel_admin_of and
-- the notification pipeline. This file adds pins and nothing else: the guarded setting connect.features.pins (Settings >
-- Connect > Pins), the message_pins table (one row per pinned message), the message_thread_prefs.pinned_at column (a thread
-- pin is per person and private, like the mute pref), the two doors msg_pin / msg_thread_pin, and the optional content-free
-- system line (messages.system_kind) that records who pinned or unpinned without quoting anything. Pin and unpin are NOT
-- audit rows; the setting change is audited like every guarded setting. Everything new is OFF until
-- connect.features.pins is turned on. Additive. No new permission key, role or grant.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.pins', '{"enabled": false}'::jsonb,
  'Connect pins (8069): the two pin kinds, the caps, the channel pinning rule and the system-line option. Changed only through admin_set_connect_pins.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_pins ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_pins_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_pins_delete ON public.settings;
CREATE TRIGGER b_settings_connect_pins BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.pins') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_pins_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.pins' OR NEW.key = 'connect.features.pins') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_pins_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.pins') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_pins() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "max_pinned_messages_per_thread": 20, "max_pinned_threads_per_user": 10, "channel_pinners": "admins", "show_pin_event_in_thread": true}'::jsonb;
  k text; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.pins';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['enabled','show_pin_event_in_thread'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out := jsonb_set(out, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'max_pinned_messages_per_thread') = 'number' AND (v ->> 'max_pinned_messages_per_thread')::numeric BETWEEN 1 AND 100 THEN
    out := jsonb_set(out, ARRAY['max_pinned_messages_per_thread'], v -> 'max_pinned_messages_per_thread'); END IF;
  IF jsonb_typeof(v -> 'max_pinned_threads_per_user') = 'number' AND (v ->> 'max_pinned_threads_per_user')::numeric BETWEEN 1 AND 50 THEN
    out := jsonb_set(out, ARRAY['max_pinned_threads_per_user'], v -> 'max_pinned_threads_per_user'); END IF;
  IF v ->> 'channel_pinners' IN ('admins','everyone') THEN out := jsonb_set(out, ARRAY['channel_pinners'], v -> 'channel_pinners'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_pins_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_pins() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_pins_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.pins';
  RETURN public.connect_pins() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.pins'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

-- Writes the whole closed shape at once (a System Admin or an all-regions delegate of admin.settings, a reason, If-Match, audited).
CREATE OR REPLACE FUNCTION public.admin_set_connect_pins(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
     OR (NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('admin.settings', 'edit') IS NOT NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or an all-regions delegate of admin.settings changes the pins settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wfe_err1('/value', 'invalid', 'Send the pins options as an object.'); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','max_pinned_messages_per_thread','max_pinned_threads_per_user','channel_pinners','show_pin_event_in_thread')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown pins option was sent.');
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','show_pin_event_in_thread'] LOOP
    IF p_value ? k AND jsonb_typeof(p_value -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/' || k, 'invalid', 'This option is yes or no.'); END IF;
  END LOOP;
  IF p_value ? 'max_pinned_messages_per_thread' AND (jsonb_typeof(p_value -> 'max_pinned_messages_per_thread') <> 'number' OR (p_value ->> 'max_pinned_messages_per_thread')::numeric NOT BETWEEN 1 AND 100) THEN
    PERFORM public.wfe_err1('/max_pinned_messages_per_thread', 'invalid', 'Between 1 and 100 pinned messages a thread.');
  END IF;
  IF p_value ? 'max_pinned_threads_per_user' AND (jsonb_typeof(p_value -> 'max_pinned_threads_per_user') <> 'number' OR (p_value ->> 'max_pinned_threads_per_user')::numeric NOT BETWEEN 1 AND 50) THEN
    PERFORM public.wfe_err1('/max_pinned_threads_per_user', 'invalid', 'Between 1 and 50 pinned threads a person.');
  END IF;
  IF p_value ? 'channel_pinners' AND (jsonb_typeof(p_value -> 'channel_pinners') <> 'string' OR p_value ->> 'channel_pinners' NOT IN ('admins','everyone')) THEN
    PERFORM public.wfe_err1('/channel_pinners', 'invalid', 'Who pins in a channel: admins or everyone.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.pins', '{"enabled": false}'::jsonb,
    'Connect pins (8069): the two pin kinds, the caps, the channel pinning rule and the system-line option. Changed only through admin_set_connect_pins.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.pins';
  cur := public.connect_pins();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.pins') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The pins settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.pins';
  PERFORM public.log_audit_write('connect_pins_update', 'setting', 'connect.features.pins', before, public.connect_pins(), btrim(p_reason));
  RETURN public.connect_pins_state();
END $$;

-- 2. The tables. message_pins: one row per pinned message (the message is the pin). Read directly by the service under the
-- messaging chain convention (participant RLS like message_reactions of 8067); written only through msg_pin. Thread pins are
-- per person and private: a column on the M2 pref row, written only through msg_thread_pin. The system line is a messages row
-- with system_kind set and no content; the body check yields for it. RLS ENABLE+FORCE, writes revoked from the app roles
-- (app_grants.sql), KEEP row in data-reset.md and data_reset_plan().
CREATE TABLE public.message_pins (
  message_id uuid NOT NULL REFERENCES public.messages (id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES public.message_threads (id) ON DELETE CASCADE,
  pinned_by uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id)
);
ALTER TABLE public.message_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_pins FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_pins FOR SELECT USING (
  public.app_is_seeding()
  OR EXISTS (SELECT 1 FROM public.message_participants p
             WHERE p.thread_id = message_pins.thread_id AND p.user_id = public.app_actor() AND p.left_at IS NULL));
CREATE POLICY rls_seed_write ON public.message_pins FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_pins TO pmis_definer;

ALTER TABLE public.message_thread_prefs ADD COLUMN IF NOT EXISTS pinned_at timestamptz;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS system_kind text;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS system_message_id uuid REFERENCES public.messages (id);
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_system_kind_check;
ALTER TABLE public.messages ADD CONSTRAINT messages_system_kind_check CHECK (system_kind IN ('pin','unpin'));
ALTER TABLE public.messages DROP CONSTRAINT messages_body_check;
ALTER TABLE public.messages ADD CONSTRAINT messages_body_check
  CHECK ((char_length(body) <= 5000) AND (system_kind IS NOT NULL OR (deleted_at IS NOT NULL) OR (char_length(btrim(body)) >= 1)));

-- 3. The doors.
-- Pin or unpin a message: the module switch must be on, the caller a participant of the thread, not a self-muted channel
-- member, the channel not archived, the message not tombstoned, in a channel with channel_pinners=admins the caller a channel
-- admin, and the per-thread cap not reached (at the cap the action says so - the oldest pin is never dropped silently).
-- Idempotent: pinning a pinned message only moves its created_at (the repin of the design); unpinning an unpinned message is a
-- no-op. An existing pin survives edits and dies with the tombstone in the panel (the row stays, the reads skip it). When
-- show_pin_event_in_thread is on, a content-free system line records who pinned or unpinned.
CREATE OR REPLACE FUNCTION public.msg_pin(p_message uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_pins();
  m public.messages%ROWTYPE; t public.message_threads%ROWTYPE; had boolean; pins int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'pins are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_on IS NULL THEN RAISE EXCEPTION 'on is true or false' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO m FROM public.messages WHERE id = p_message;
  IF m.id IS NULL THEN RAISE EXCEPTION 'unknown message' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(m.thread_id) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = m.thread_id;
  SELECT EXISTS (SELECT 1 FROM public.message_pins WHERE message_id = p_message) INTO had;
  IF p_on THEN
    -- A new pin is a write: an archived channel and a self-muted channel member refuse it; an unpin stays allowed (like unreact).
    IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF t.kind = 'channel' AND EXISTS (SELECT 1 FROM public.message_thread_prefs pr
        WHERE pr.thread_id = m.thread_id AND pr.user_id = a AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now())) THEN
      RAISE EXCEPTION 'a muted channel member cannot pin' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF t.kind = 'channel' AND f ->> 'channel_pinners' = 'admins' AND NOT public.msg_channel_admin_of(m.thread_id) THEN
      RAISE EXCEPTION 'only a channel admin pins in this channel' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'a removed message cannot be pinned' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF NOT had THEN
      SELECT count(*) INTO pins FROM public.message_pins WHERE thread_id = m.thread_id;
      IF pins >= (f ->> 'max_pinned_messages_per_thread')::int THEN RAISE EXCEPTION 'the pinned messages of this thread are full' USING ERRCODE = 'check_violation'; END IF;
    END IF;
    INSERT INTO public.message_pins (message_id, thread_id, pinned_by) VALUES (p_message, m.thread_id, a)
    ON CONFLICT (message_id) DO UPDATE SET pinned_by = EXCLUDED.pinned_by, created_at = now();
    IF NOT had AND (f ->> 'show_pin_event_in_thread')::boolean THEN
      INSERT INTO public.messages (thread_id, author_id, body, system_kind, system_message_id) VALUES (m.thread_id, a, '', 'pin', p_message);
    END IF;
  ELSE
    DELETE FROM public.message_pins WHERE message_id = p_message;
    IF had AND (f ->> 'show_pin_event_in_thread')::boolean THEN
      INSERT INTO public.messages (thread_id, author_id, body, system_kind, system_message_id) VALUES (m.thread_id, a, '', 'unpin', p_message);
    END IF;
  END IF;
END $$;

-- Pin or unpin a thread at the top of my own list: per person and private, like the mute pref. The module switch must be on,
-- the caller a participant, not a self-muted channel member, the channel not archived, and the per-person cap not reached.
-- Idempotent: pinning a pinned thread only moves its pinned_at; unpinning an unpinned thread is a no-op.
CREATE OR REPLACE FUNCTION public.msg_thread_pin(p_thread uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); f jsonb := public.connect_pins();
  t public.message_threads%ROWTYPE; had boolean; pins int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (f ->> 'enabled')::boolean THEN RAISE EXCEPTION 'pins are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_on IS NULL THEN RAISE EXCEPTION 'on is true or false' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF t.id IS NULL THEN RAISE EXCEPTION 'unknown thread' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF t.kind = 'channel' AND EXISTS (SELECT 1 FROM public.message_thread_prefs pr
      WHERE pr.thread_id = p_thread AND pr.user_id = a AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now())) THEN
    RAISE EXCEPTION 'a muted channel member cannot pin' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT pinned_at IS NOT NULL INTO had FROM public.message_thread_prefs WHERE thread_id = p_thread AND user_id = a;
  had := coalesce(had, false);
  IF p_on THEN
    IF NOT had THEN
      SELECT count(*) INTO pins FROM public.message_thread_prefs WHERE user_id = a AND pinned_at IS NOT NULL;
      IF pins >= (f ->> 'max_pinned_threads_per_user')::int THEN RAISE EXCEPTION 'your pinned threads are full' USING ERRCODE = 'check_violation'; END IF;
    END IF;
    INSERT INTO public.message_thread_prefs (thread_id, user_id, pinned_at) VALUES (p_thread, a, now())
    ON CONFLICT (thread_id, user_id) DO UPDATE SET pinned_at = now(), updated_at = now();
  ELSE
    UPDATE public.message_thread_prefs SET pinned_at = NULL, updated_at = now() WHERE thread_id = p_thread AND user_id = a AND pinned_at IS NOT NULL;
  END IF;
END $$;

-- 4. EXECUTE on the doors, same shape as 2110/8056/8067/8068. New functions lose the default PUBLIC execute (9403 canon);
-- internal tables stay behind RLS. No OWNER TO: the creating role is the definer (CREATE OR REPLACE keeps owner and grants).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_pins()', 'connect_pins_open()', 'connect_pins_state()',
    'admin_set_connect_pins(jsonb,text,integer)', 'msg_pin(uuid,boolean)', 'msg_thread_pin(uuid,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_pins() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_pins_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_pins_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_pins(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_pin(uuid, boolean) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_thread_pin(uuid, boolean) TO pmis_app;
  END IF;
END $$;

-- Data reset plan (house pattern 0370): message_pins are KEEP like their messages siblings (0011/2110/8067). Without a row in
-- data_reset_plan() the coverage guard of data_reset_core refuses any reset ("tables without a decision"). The stored function
-- text is patched in place, idempotent; the anchor must be found exactly once.
DO $$
DECLARE def text; anchor text := $q$'message_thread_prefs', 'message_attachments', 'message_links', 'message_versions', 'message_reads', 'message_reactions',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_pins' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_thread_prefs', 'message_attachments', 'message_links', 'message_versions', 'message_reads', 'message_reactions', 'message_pins',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.message_pins TO pmis_reset_owner;
  END IF;
END $$;
