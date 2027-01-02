-- 8080_ask_ux: the Connect Ask assistant surface (design docs/spec/connect-ask.md, spec commit 0cad36e812, auto-adopted
-- 2026-12-10). Mirror: db/sql/8080_ask_ux.sql (kept identical to prisma/migrations/8080_ask_ux/migration.sql).
--
-- Follower of 2100_msg_open / 2110_msg_channels / 8056-8078: the base owns the settings doors, the audit trail and the
-- permission engine. This file adds the Ask surface and nothing else: the guarded setting connect.features.ask
-- (Settings > Connect > Ask), the per-person ask_threads and ask_messages tables, the three caller doors
-- (ask_ask / ask_thread_list / ask_thread_drop), the answer-writer door the N-140 engine calls when it lands
-- (ask_answer_write), and the retention sweep (ask_retention_sweep). Everything new is OFF until
-- connect.features.ask is turned on. Additive. No new permission key, role or grant: View on a module is the scope.
--
-- Decisions from the design, recorded for the owner:
--   * Read-only, always: Ask answers; it never writes, triggers or changes business data (owner decision 2026-12-02,
--     N-140). The answering engine (N-140 phases A-C) lands as its own PRs; this surface carries the queue, the
--     writer door it calls, the audit rows and the panel. Until the engine lands, a question waits unanswered.
--   * An Ask conversation is personal and private to its asker, like a draft: reads are row-security direct
--     (ask_threads.user_id = app_actor; ask_messages through its thread), there is no participant concept and no one
--     else ever reads another person's Ask threads.
--   * The scope check lives in ask_ask itself: the asker must hold View on at least one in-scope register module
--     (the wf_actor_regions union, System Admin included), otherwise the refusal is the design's plain sentence, with
--     no hint of what exists. modules_in_scope defaults to every module that owns an active register; a module drops
--     out only by the admin listing a smaller set, never by hiding failures.
--   * Honesty at the door: ask_answer_write refuses a citation that is not a labelled link into the system
--     (href starts with '/', label non-empty); an empty citation list is the plain no-records answer, written
--     instead of leaving the question waiting forever.
--   * Every question and every answer is an audit row ('ask_question' / 'ask_answer') with the citations, per the
--     owner decision that the assistant is audited. The answer's audit row carries actor NULL (the engine).
--   * The retention sweep runs whether or not the module is on (like 8078's expire_due): old Ask threads leave on the
--     setting's schedule; deletion is also manual per thread (ask_thread_drop).
--   * E2E stance: Ask reads the system's registers, never message content; sharing an answer into a thread reuses the
--     ordinary msg_reply door, so an E2E thread encrypts it on the device like any message.

-- 1. The guarded setting.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('connect.features.ask', '{"enabled": false}'::jsonb,
  'Connect Ask assistant (8080): the master door, the daily question cap, conversation retention, share-to-thread and the register modules in scope. Changed only through admin_set_connect_ask.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_connect_ask ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_ask_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_connect_ask_delete ON public.settings;
CREATE TRIGGER b_settings_connect_ask BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'connect.features.ask') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_ask_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.ask' OR NEW.key = 'connect.features.ask') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_connect_ask_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'connect.features.ask') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as its default (closed, off). modules_in_scope has no constant
-- default: it is every module that owns an active register, live, until the admin stores a smaller list.
CREATE OR REPLACE FUNCTION public.connect_ask() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; mods jsonb; ask_cfg jsonb;
  d CONSTANT jsonb := '{"enabled": false, "daily_questions_per_user": 100, "conversation_retention_days": 90, "allow_share_to_thread": true}'::jsonb; out jsonb := d;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'connect.features.ask';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' THEN
    IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN out := jsonb_set(out, ARRAY['enabled'], v -> 'enabled'); END IF;
    IF jsonb_typeof(v -> 'daily_questions_per_user') = 'number' AND (v ->> 'daily_questions_per_user')::numeric BETWEEN 1 AND 1000 THEN
      out := jsonb_set(out, ARRAY['daily_questions_per_user'], v -> 'daily_questions_per_user'); END IF;
    IF jsonb_typeof(v -> 'conversation_retention_days') = 'number' AND (v ->> 'conversation_retention_days')::numeric BETWEEN 1 AND 365 THEN
      out := jsonb_set(out, ARRAY['conversation_retention_days'], v -> 'conversation_retention_days'); END IF;
    IF jsonb_typeof(v -> 'allow_share_to_thread') = 'boolean' THEN out := jsonb_set(out, ARRAY['allow_share_to_thread'], v -> 'allow_share_to_thread'); END IF;
    IF jsonb_typeof(v -> 'modules_in_scope') = 'array' THEN out := jsonb_set(out, ARRAY['modules_in_scope'], v -> 'modules_in_scope'); END IF;
  END IF;
  -- AI/Ask independence: the single Ask switch and daily cap live in ask.features (3210) and govern
  -- this surface whenever the Ask module is present; the connect values are fallback only while it is absent.
  SELECT value INTO ask_cfg FROM public.settings WHERE key = 'ask.features';
  IF ask_cfg IS NOT NULL AND jsonb_typeof(ask_cfg) = 'object' THEN
    IF jsonb_typeof(ask_cfg -> 'enabled') = 'boolean' THEN out := jsonb_set(out, ARRAY['enabled'], ask_cfg -> 'enabled'); END IF;
    IF jsonb_typeof(ask_cfg -> 'daily_questions_per_user') = 'number'
       AND (ask_cfg ->> 'daily_questions_per_user')::numeric BETWEEN 0 AND 1000 THEN
      out := jsonb_set(out, ARRAY['daily_questions_per_user'], ask_cfg -> 'daily_questions_per_user'); END IF;
    IF jsonb_typeof(ask_cfg -> 'max_question_chars') = 'number' THEN
      out := jsonb_set(out, ARRAY['max_question_chars'], ask_cfg -> 'max_question_chars'); END IF;
  END IF;
  IF NOT (out ? 'modules_in_scope') THEN
    SELECT coalesce(jsonb_agg(DISTINCT module_key ORDER BY module_key), '[]'::jsonb) INTO mods
    FROM public.register_definitions WHERE is_active;
    out := out || jsonb_build_object('modules_in_scope', mods);
  END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.connect_ask_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (public.connect_ask() ->> 'enabled')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.connect_ask_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'connect.features.ask';
  RETURN public.connect_ask() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('connect.features.ask'),
    'can_edit', coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
              AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_connect_ask(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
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
      WHERE kk NOT IN ('enabled','daily_questions_per_user','conversation_retention_days','allow_share_to_thread','modules_in_scope')) > 0 THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown Ask option was sent.');
  END IF;
  IF p_value ? 'enabled' AND jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'This option is yes or no.'); END IF;
  IF p_value ? 'daily_questions_per_user' AND (jsonb_typeof(p_value -> 'daily_questions_per_user') <> 'number'
      OR (p_value ->> 'daily_questions_per_user')::int NOT BETWEEN 1 AND 1000) THEN
    PERFORM public.wfe_err1('/daily_questions_per_user', 'invalid', 'The daily question limit is 1 to 1000.');
  END IF;
  IF p_value ? 'conversation_retention_days' AND (jsonb_typeof(p_value -> 'conversation_retention_days') <> 'number'
      OR (p_value ->> 'conversation_retention_days')::int NOT BETWEEN 1 AND 365) THEN
    PERFORM public.wfe_err1('/conversation_retention_days', 'invalid', 'Ask conversations are kept 1 to 365 days.');
  END IF;
  IF p_value ? 'allow_share_to_thread' AND jsonb_typeof(p_value -> 'allow_share_to_thread') <> 'boolean' THEN
    PERFORM public.wfe_err1('/allow_share_to_thread', 'invalid', 'This option is yes or no.'); END IF;
  IF p_value ? 'modules_in_scope' AND (jsonb_typeof(p_value -> 'modules_in_scope') <> 'array'
      OR jsonb_array_length(p_value -> 'modules_in_scope') > 200
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value -> 'modules_in_scope') e
                 WHERE jsonb_typeof(e) <> 'string' OR e #>> '{}' !~ '^[a-z][a-z_.]{0,40}$')) THEN
    PERFORM public.wfe_err1('/modules_in_scope', 'invalid', 'The scope is a list of module keys.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('connect.features.ask', '{"enabled": false}'::jsonb,
    'Connect Ask assistant (8080): the master door, the daily question cap, conversation retention, share-to-thread and the register modules in scope. Changed only through admin_set_connect_ask.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO before FROM public.settings WHERE key = 'connect.features.ask';
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('connect.features.ask') THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The Ask settings changed since they were read.'));
  END IF;
  UPDATE public.settings SET value = coalesce(value, '{}'::jsonb) || p_value, updated_at = now(), updated_by = public.app_actor()
  WHERE key = 'connect.features.ask';
  PERFORM public.log_audit_write('connect_ask_update', 'setting', 'connect.features.ask', before, public.connect_ask(), btrim(p_reason));
  RETURN public.connect_ask_state();
END $$;

-- 2. The tables (KEEP rows in data-reset.md and data_reset_plan(); the app_grants.sql REVOKE lines name both roles).
-- Personal and private to the asker: the only reader is the owner (ask_threads.user_id = app_actor; ask_messages
-- through its thread). Writes only through the doors.
CREATE TABLE public.ask_threads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  title           text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ask_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ask_threads FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.ask_threads FOR SELECT USING (
  public.app_is_seeding() OR user_id = public.app_actor());
CREATE POLICY rls_seed_write ON public.ask_threads FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ask_threads TO pmis_definer;

CREATE TABLE public.ask_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id  uuid NOT NULL REFERENCES public.ask_threads (id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('question', 'answer')),
  body       text NOT NULL,
  citations  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ask_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ask_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.ask_messages FOR SELECT USING (
  public.app_is_seeding() OR EXISTS (SELECT 1 FROM public.ask_threads t WHERE t.id = thread_id AND t.user_id = public.app_actor()));
CREATE POLICY rls_seed_write ON public.ask_messages FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ask_messages TO pmis_definer;

-- 3. The caller doors.
-- ask_ask: queue a question. The module switch must be on; the asker must hold View on at least one in-scope register
-- module (the design's plain no-access sentence otherwise, never a hint of what exists); the daily cap refuses. A NULL
-- thread opens a new conversation titled from the question; a given thread must be the caller's own (a stranger's id
-- reads as not found, never as someone else's). Every queued question is an audit row.
CREATE OR REPLACE FUNCTION public.ask_ask(p_thread uuid, p_question text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s jsonb := public.connect_ask(); tid uuid; mid uuid; q int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (s ->> 'enabled')::boolean THEN
    RAISE EXCEPTION 'ask is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_question IS NULL OR btrim(p_question) = '' THEN
    RAISE EXCEPTION 'the question is empty' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF char_length(p_question) > least(2000, coalesce((s ->> 'max_question_chars')::int, 2000)) THEN
    RAISE EXCEPTION 'the question is too long' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(s -> 'modules_in_scope') m
                 WHERE public.wf_actor_regions(m, 'view') IS NULL
                    OR coalesce(array_length(public.wf_actor_regions(m, 'view'), 1), 0) > 0) THEN
    RAISE EXCEPTION 'you do not have View on this data' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*) INTO q FROM public.ask_messages m2 JOIN public.ask_threads t2 ON t2.id = m2.thread_id
   WHERE t2.user_id = a AND m2.role = 'question' AND m2.created_at >= date_trunc('day', now());
  IF (s ->> 'daily_questions_per_user')::int > 0 AND q >= (s ->> 'daily_questions_per_user')::int THEN
    RAISE EXCEPTION 'the daily question limit is reached' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_thread IS NULL THEN
    INSERT INTO public.ask_threads (user_id, title) VALUES (a, left(btrim(p_question), 80)) RETURNING id INTO tid;
  ELSE
    tid := p_thread;
    IF NOT EXISTS (SELECT 1 FROM public.ask_threads t WHERE t.id = tid AND t.user_id = a) THEN
      RAISE EXCEPTION 'ask thread not found' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  INSERT INTO public.ask_messages (thread_id, role, body) VALUES (tid, 'question', p_question) RETURNING id INTO mid;
  UPDATE public.ask_threads SET last_message_at = now() WHERE id = tid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('ask_question', 'ask_thread', tid::text, jsonb_build_object('message_id', mid, 'question', left(p_question, 2000)), a);
  RETURN jsonb_build_object('thread_id', tid, 'message_id', mid);
END $$;

-- ask_thread_list: the caller's own conversations, newest activity first, with a message count.
CREATE OR REPLACE FUNCTION public.ask_thread_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
             'id', t.id, 'title', t.title, 'created_at', t.created_at, 'last_message_at', t.last_message_at,
             'message_count', (SELECT count(*) FROM public.ask_messages m WHERE m.thread_id = t.id))
           ORDER BY t.last_message_at DESC)
    FROM public.ask_threads t WHERE t.user_id = a), '[]'::jsonb);
END $$;

-- ask_thread_drop: delete one of the caller's own conversations, messages with it (the cascade). A stranger's id reads
-- as not found.
CREATE OR REPLACE FUNCTION public.ask_thread_drop(p_thread uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.ask_threads WHERE id = p_thread AND user_id = a;
  IF NOT FOUND THEN RAISE EXCEPTION 'ask thread not found' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

-- 4. The answer-writer door: the N-140 engine calls this when it lands (the jobs worker, no actor context). The honesty
-- rule is structural: no citations, no answer; every citation is a labelled link into the system. The audit row carries
-- actor NULL (the engine, not a person).
CREATE OR REPLACE FUNCTION public.ask_answer_write(p_thread uuid, p_body text, p_citations jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tid uuid; mid uuid;
BEGIN
  IF p_body IS NULL OR btrim(p_body) = '' THEN
    RAISE EXCEPTION 'the answer is empty' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_citations IS NULL OR jsonb_typeof(p_citations) <> 'array' THEN
    RAISE EXCEPTION 'citations are a list' USING ERRCODE = 'invalid_parameter_value'; END IF;
  -- An empty citation list is the plain no-records answer (written, never left waiting); any
  -- citation present must still be a labelled link into the system (checked below).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_citations) c
             WHERE jsonb_typeof(c) <> 'object'
                OR coalesce(nullif(btrim(c ->> 'href'), ''), '') = ''
                OR (c ->> 'href') !~ '^/'
                OR coalesce(nullif(btrim(c ->> 'label'), ''), '') = '') THEN
    RAISE EXCEPTION 'a citation is a labelled link into the system' USING ERRCODE = 'invalid_parameter_value'; END IF;
  SELECT id INTO tid FROM public.ask_threads WHERE id = p_thread;
  IF NOT FOUND THEN RAISE EXCEPTION 'ask thread not found' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.ask_messages (thread_id, role, body, citations) VALUES (tid, 'answer', p_body, p_citations) RETURNING id INTO mid;
  UPDATE public.ask_threads SET last_message_at = now() WHERE id = tid;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('ask_answer', 'ask_thread', tid::text, jsonb_build_object('message_id', mid, 'citations', p_citations), NULL);
  RETURN mid;
END $$;

-- 5. The retention sweep (the jobs tick calls it like 8078's msg_external_expire_due): conversations idle longer than
-- the setting's retention leave, messages with them. Runs whether or not the module is on; the default is 90 days.
CREATE OR REPLACE FUNCTION public.ask_retention_sweep() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  WITH gone AS (
    DELETE FROM public.ask_threads t
    WHERE t.last_message_at < now() - make_interval(days => (SELECT coalesce(nullif(value ->> 'conversation_retention_days', '')::int, 90)
                                                             FROM public.settings WHERE key = 'connect.features.ask'))
    RETURNING 1)
  SELECT count(*) INTO n FROM gone;
  RETURN n;
END $$;

-- 6. Data reset plan (house pattern 0370): ask_threads and ask_messages are KEEP like their messages siblings.
DO $$
DECLARE def text; anchor text := $q$'message_pins', 'link_previews', 'message_link_hides', 'message_drafts', 'external_channel_invites',$q$; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('ask_threads' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: messages anchor found % times, expected exactly 1', n; END IF;
    def := replace(def, anchor, $q$'message_pins', 'link_previews', 'message_link_hides', 'message_drafts', 'external_channel_invites', 'ask_threads', 'ask_messages',$q$);
    EXECUTE def;
  END IF;
END $$;

-- The reset owner reads and marks the KEEP tables (0152 pattern).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.ask_threads TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.ask_messages TO pmis_reset_owner;
  END IF;
END $$;

-- 7. EXECUTE on the doors, same shape as 8069-8078. New functions lose the default PUBLIC execute (9403 canon). The
-- definer roles get EXECUTE too (definer-to-definer calls: ask_retention_sweep is called from the jobs worker's door
-- chain, and the doors read the tables whose ownership the 9403 sweep may move to sham_definer).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['connect_ask()', 'connect_ask_open()', 'connect_ask_state()',
    'admin_set_connect_ask(jsonb,text,integer)', 'ask_ask(uuid,text)', 'ask_thread_list()', 'ask_thread_drop(uuid)',
    'ask_answer_write(uuid,text,jsonb)', 'ask_retention_sweep()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.connect_ask() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_ask_open() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.connect_ask_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_set_connect_ask(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ask_ask(uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ask_thread_list() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ask_thread_drop(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ask_answer_write(uuid, text, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ask_retention_sweep() TO pmis_app;
  END IF;
  FOREACH f IN ARRAY ARRAY['sham_definer', 'pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_ask() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_ask_open() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.connect_ask_state() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.admin_set_connect_ask(jsonb, text, integer) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ask_ask(uuid, text) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ask_thread_list() TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ask_thread_drop(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ask_answer_write(uuid, text, jsonb) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.ask_retention_sweep() TO %I', f);
    END IF;
  END LOOP;
END $$;
