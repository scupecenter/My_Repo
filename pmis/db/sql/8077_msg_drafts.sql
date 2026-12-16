-- 8077_msg_drafts: message drafts in Connect (design docs/spec/connect-external-drafts.md, auto-adopted 2026-12-10).
-- Mirror: db/sql/8077_msg_drafts.sql (kept identical to prisma/migrations/8077_msg_drafts/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 8056_msg_open / 8067/8068/8069/8071/8072/8074: the base owns the
-- messaging store, the guarded settings doors and the notification pipeline. This file adds unsent-message drafts and
-- nothing else: the guarded setting connect.features.drafts (Settings > Connect > Drafts), the per-thread per-user
-- message_drafts table, the msg_draft_put door, and a marked block in msg_reply that clears the draft when the message
-- lands. Everything new is OFF until connect.features.drafts is turned on. Additive. No new permission key, role or
-- grant.
--
-- Decisions from the design, recorded for the owner:
--   * A draft is personal and private to its author: reads are row-security direct (user_id = app_actor), there is no
--     read door and no audit row (the design: drafts are not audit rows).
--   * On an archived channel or a muted thread a draft is read-only: a non-empty put refuses whether the draft is new
--     or old ("refuse to save NEW drafts but keep the old one readable"); an empty body still clears, because clearing
--     is the author's own choice and the old draft stays restorable until then.
--   * A left thread fails the participant check, same refusal as msg_reply; channel threads participate through their
--     parent channel (the 8071 msg_is_participant), and the mute pref is read on the parent too (the coalesce the
--     thread payload uses), while the archive check mirrors msg_reply's own (the thread row).
--   * A send clears the draft inside msg_reply, atomically with the message insert: the app role holds no DELETE on
--     message_drafts (the app_grants.sql REVOKE line names both roles), so the clear cannot live in the service.
--   * E2E threads carry no schema marking yet (the 8068 note, the 8074 precedent): drafts ship device-local for E2E
--     threads once the E2E build lands its marking; until then a draft in an E2E thread is stored like any other.
--   * The trust-model paragraph of the design lands with the E2E trust-model doc; that doc is not in this chain.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.drafts', '{"enabled": false}'::jsonb,
  'Connect message drafts (8077): the master door, the per-draft character cap and the client save debounce. Changed only through admin_set_connect_drafts.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_drafts ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_drafts_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_drafts_delete ON public.settings;
CREATE TRIGGER b_settings_connect_drafts BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.drafts') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_drafts_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.drafts' OR NEW.key = 'connect.features.drafts') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_drafts_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.drafts') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off).
CREATE OR REPLACE FUNCTION public.connect_drafts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d CONSTANT jsonb := '{"enabled": false, "max_draft_chars": 10000, "save_debounce_ms": 1500}'::jsonb; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.drafts';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN out := jsonb_set(out, ARRAY['enabled'], v -> 'enabled'); END IF;
  IF jsonb_typeof(v -> 'max_draft_chars') = 'number' AND (v ->> 'max_draft_chars')::numeric BETWEEN 100 AND 50000 THEN
    out := jsonb_set(out, ARRAY['max_draft_chars'], v -> 'max_draft_chars'); END IF;
  IF jsonb_typeof(v -> 'save_debounce_ms') = 'number' AND (v ->> 'save_debounce_ms')::numeric BETWEEN 250 AND 10000 THEN
    out := jsonb_set(out, ARRAY['save_debounce_ms'], v -> 'save_debounce_ms'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_drafts_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_drafts() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_drafts_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.drafts';
  RETURN public.connect_drafts() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.drafts'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_connect_drafts(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    RAISE EXCEPTION 'not allowed to edit settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A settings patch must be an object.')); END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Give a reason for the settings change.')); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value) kk
      WHERE kk NOT IN ('enabled','max_draft_chars','save_debounce_ms')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown drafts option was sent.');
  END IF;
  IF p_value ? 'enabled' AND jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'This option is yes or no.'); END IF;
  IF p_value ? 'max_draft_chars' AND (jsonb_typeof(p_value -> 'max_draft_chars') <> 'number'
      OR (p_value ->> 'max_draft_chars')::int NOT BETWEEN 100 AND 50000) THEN
    PERFORM public.wfe_err1('/max_draft_chars', 'invalid', 'A draft is 100 to 50000 characters.');
  END IF;
  IF p_value ? 'save_debounce_ms' AND (jsonb_typeof(p_value -> 'save_debounce_ms') <> 'number'
      OR (p_value ->> 'save_debounce_ms')::int NOT BETWEEN 250 AND 10000) THEN
    PERFORM public.wfe_err1('/save_debounce_ms', 'invalid', 'The save debounce is 250 to 10000 milliseconds.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.drafts', '{"enabled": false}'::jsonb,
    'Connect message drafts (8077): the master door, the per-draft character cap and the client save debounce. Changed only through admin_set_connect_drafts.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.drafts';
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.drafts') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The drafts settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.drafts';
  PERFORM public.log_audit_write('connect_drafts_update', 'setting', 'connect.features.drafts', before, public.connect_drafts(), btrim(p_reason));
  RETURN public.connect_drafts_state();
END $$;

-- 2. The table (KEEP row in data-reset.md and data_reset_plan(); the app_grants.sql REVOKE line names both roles).
-- One draft per thread per author. Personal and private: the only reader is the author (user_id = app_actor); there is
-- no participant policy because no one else may ever see an unsent draft. Writes only through msg_draft_put.
CREATE TABLE public.message_drafts (
  thread_id      uuid NOT NULL REFERENCES public.message_threads (id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  body           text NOT NULL,
  attachment_ids uuid[] NOT NULL DEFAULT '{}',
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, user_id)
);
ALTER TABLE public.message_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.message_drafts FOR SELECT USING (
  public.app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_seed_write ON public.message_drafts FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_drafts TO pmis_definer;

-- 3. The door.
-- msg_draft_put: save the caller's draft for a thread. The module switch must be on and the caller a participant who has
-- not left. An archived channel or a muted thread is read-only: a non-empty put refuses, new draft or old. An empty
-- body clears the draft (the composer cleared by hand). Over the character cap refuses. Not an audit row (the design):
-- the draft is unsent words, and the audit trail starts when the message lands.
CREATE OR REPLACE FUNCTION public.msg_draft_put(p_thread uuid, p_body text, p_attachment_ids uuid[] DEFAULT '{}') RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.message_threads%ROWTYPE; s jsonb := public.connect_drafts();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (s ->> 'enabled')::boolean THEN
    RAISE EXCEPTION 'drafts are off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.msg_is_participant(p_thread) THEN
    RAISE EXCEPTION 'not a participant of this thread' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.message_threads WHERE id = p_thread;
  IF btrim(coalesce(p_body, '')) = '' THEN
    DELETE FROM public.message_drafts WHERE thread_id = p_thread AND user_id = a;
    RETURN;
  END IF;
  IF t.kind = 'channel' AND t.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'the channel is archived' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF EXISTS (SELECT 1 FROM public.message_thread_prefs pr
             WHERE pr.thread_id = coalesce(t.parent_channel_id, p_thread) AND pr.user_id = a
               AND pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now())) THEN
    RAISE EXCEPTION 'the thread is muted' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF char_length(p_body) > (s ->> 'max_draft_chars')::int THEN
    RAISE EXCEPTION 'the draft is longer than the character limit' USING ERRCODE = 'invalid_parameter_value'; END IF;
  INSERT INTO public.message_drafts (thread_id, user_id, body, attachment_ids)
  VALUES (p_thread, a, p_body, coalesce(p_attachment_ids, '{}'))
  ON CONFLICT (thread_id, user_id) DO UPDATE
    SET body = EXCLUDED.body, attachment_ids = EXCLUDED.attachment_ids, updated_at = now();
END $$;

-- 4. msg_reply (8071 shape, unchanged except the marked block): a send clears the caller's draft for the thread,
-- atomically with the message insert. Unconditional: the row only ever exists while the module was on, and clearing a
-- stale row after the module was turned off costs nothing and loses no sent words.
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
  -- 8077: a send clears the draft.
  DELETE FROM public.message_drafts WHERE thread_id = p_thread AND user_id = a;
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

-- 5. Data reset plan (house pattern 0370): message_drafts is KEEP like its messages siblings.
DO $$
DECLARE def text; anchor text := $q$'message_pins', 'link_previews', 'message_link_hides',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('message_drafts' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_pins', 'link_previews', 'message_link_hides', 'message_drafts',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.message_drafts TO pmis_reset_owner;
  END IF;
END $$;

-- 6. EXECUTE on the doors, same shape as 8069/8071/8072/8074. New functions lose the default PUBLIC execute (9403
-- canon); msg_reply is CREATE OR REPLACE and keeps its owner and grants. The definer roles get EXECUTE too
-- (definer-to-definer calls: msg_reply, sham_definer-owned since 8056, deletes from message_drafts after the 9403
-- sweep moves the table's ownership to sham_definer, exactly like its 8071 writes to message_thread_prefs).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_drafts()', 'connect_drafts_open()', 'connect_drafts_state()',
    'admin_set_connect_drafts(jsonb,text,integer)', 'msg_draft_put(uuid,text,uuid[])'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_drafts() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_drafts_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_drafts_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_drafts(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.msg_draft_put(uuid, text, uuid[]) TO pmis_app;
  END IF;
  FOREACH f IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_drafts() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_drafts_open() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_drafts_state() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_set_connect_drafts(jsonb, text, integer) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.msg_draft_put(uuid, text, uuid[]) TO %I', f);
    END IF;
  END LOOP;
END $$;
