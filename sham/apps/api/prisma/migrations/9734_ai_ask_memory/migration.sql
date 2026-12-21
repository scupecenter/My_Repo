-- ---------------------------------------------------------------------------------------------------------------------
-- 9734_ai_ask_memory: short multi-turn sessions for the free-form ask (ITEM-ASK-MEMORY; design adopted by Ahmed 01:51).
-- Mirror: db/sql/9734_ai_ask_memory.sql (kept identical to prisma/migrations/9734_ai_ask_memory/migration.sql).
-- Stacked on the ask line: 1661 -> 1662 -> 9587 -> 9588 -> 9610.
--
-- WHAT. With the ask memory switch on (ai.config features.ask_memory, default off like every feature) a signed-in caller
-- with the ai view right can hold a short conversation with the ask: a session of at most 50 turns, owned by its caller,
-- expiring 24 hours after its last turn. The ask itself is unchanged: every turn is read as the caller through the AI
-- record reader (row security, masked fields omitted) and audited as an ai_calls row with feature 'ask' (no CHECK change).
-- Door tables: the app role has no direct grant; every read and write goes through the functions below.
--
--   * ai_ask_sessions: the session (owner, title from the first question, 24-hour expiry refreshed on every turn).
--   * ai_ask_turns: the turns (seq 1..50, question, answer, sources, the turn's ai_calls row).
--   * ai.config features gains ask_memory (default false): ai_cfg() and admin_set_ai_config() rebuilt from their LIVE
--     text with only the ask_memory lines added - and the retention_days field of 1662 restored, which the 9588 rebuild
--     had dropped (union of both; flagged in the PR). ask_memory needs ask: saving one without the other is refused
--     (422, path /features/ask_memory) - refuse, never a silent cascade.
--   * ai_ask_memory_tick(): the daily sweep next to ai_retention_tick() (1662 pattern); job_registry gains ai_ask_memory
--     (daily, on by default, switchable in Settings). Deletes the expired sessions; the turns go with them (CASCADE).
--   * Data reset: both tables are wiped (personal working memory, never configuration; KEEP does not apply);
--     data_reset_plan() and the delete order of data_reset_core() patched in place, pmis_reset_owner gets SELECT + DELETE.
-- No existing role, grant or default changes.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.ai_ask_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  title text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT ai_ask_sessions_expiry CHECK (expires_at > created_at)
);
CREATE INDEX ai_ask_sessions_owner_idx ON public.ai_ask_sessions (user_id, expires_at);

CREATE TABLE public.ai_ask_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ai_ask_sessions(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  question text NOT NULL,
  answer text NOT NULL,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  call_id uuid REFERENCES public.ai_calls(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_ask_turns_seq UNIQUE (session_id, seq),
  CONSTRAINT ai_ask_turns_seq_range CHECK (seq BETWEEN 1 AND 50)
);

ALTER TABLE public.ai_ask_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_ask_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_ask_sessions_definer ON public.ai_ask_sessions TO pmis_definer USING (true) WITH CHECK (true);
ALTER TABLE public.ai_ask_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_ask_turns FORCE ROW LEVEL SECURITY;
CREATE POLICY ai_ask_turns_definer ON public.ai_ask_turns TO pmis_definer USING (true) WITH CHECK (true);

COMMENT ON TABLE public.ai_ask_sessions IS '9734: a short multi-turn ask session. Owned by its caller, expires 24 hours after its last turn; only the definer doors touch it. Wiped on data reset and by the daily ai_ask_memory sweep.';
COMMENT ON TABLE public.ai_ask_turns IS '9734: one turn of an ask session (question, answer, sources, the ai_calls audit row). The redact[] list of ai.config is applied before storage.';

-- The shared gate for the session doors: a signed-in actor, the ai view right, access not off, ask and ask_memory both on.
CREATE OR REPLACE FUNCTION public.ai_ask_memory_gate() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c jsonb := public.ai_cfg();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (c ->> 'access') = 'off' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'AI is switched off.')); END IF;
  IF NOT coalesce((c -> 'features' ->> 'ask')::boolean, false) OR NOT coalesce((c -> 'features' ->> 'ask_memory')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This AI feature is switched off.'));
  END IF;
  IF NOT public.app_has_permission(public.app_actor(), 'ai', 'view') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No right to use AI features.')); END IF;
  IF coalesce((c -> 'memory' ->> 'emergency_stop')::boolean, false) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Ask memory is stopped by the emergency stop.')); END IF;
  RETURN a;
END $$;

-- Open a session. The 21st live session expires the caller's own oldest, so starting a conversation never fails.
CREATE OR REPLACE FUNCTION public.ai_ask_session_create() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate(); s public.ai_ask_sessions%ROWTYPE; mem jsonb := coalesce(public.ai_cfg() -> 'memory', '{}'::jsonb);
BEGIN
  -- grant-gate: the caller check is ai_ask_memory_gate() in the DECLARE above (signed-in actor, ai view right, ask + ask_memory switches, access not off, emergency stop off); the rows written are the caller's own.
  IF (SELECT count(*) FROM public.ai_ask_sessions WHERE user_id = a AND expires_at > now()) >= coalesce((mem ->> 'max_sessions')::int, 20) THEN
    UPDATE public.ai_ask_sessions SET expires_at = now()
    WHERE id = (SELECT id FROM public.ai_ask_sessions WHERE user_id = a AND expires_at > now() ORDER BY created_at ASC LIMIT 1);
  END IF;
  INSERT INTO public.ai_ask_sessions (user_id, expires_at) VALUES (a, now() + make_interval(hours => coalesce((mem ->> 'session_ttl_hours')::int, 24))) RETURNING * INTO s;
  PERFORM public.log_audit_write('ai_ask_session_create', 'ai_ask_session', s.id::text, NULL, jsonb_build_object('expires_at', s.expires_at), '');
  RETURN jsonb_build_object('id', s.id, 'title', s.title, 'created_at', s.created_at, 'expires_at', s.expires_at, 'state', s.state);
END $$;

-- Mine, newest first, at most 20, the expired excluded.
CREATE OR REPLACE FUNCTION public.ai_ask_session_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'created_at', s.created_at, 'updated_at', s.updated_at, 'expires_at', s.expires_at, 'state', s.state) ORDER BY s.updated_at DESC)
    FROM (SELECT * FROM public.ai_ask_sessions WHERE user_id = a AND expires_at > now() ORDER BY updated_at DESC LIMIT 20) s), '[]'::jsonb);
END $$;

-- The session plus its turns in seq order. Owner only; a stranger (or an expired session) reads as not found, so existence is not leaked.
CREATE OR REPLACE FUNCTION public.ai_ask_session_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate(); s public.ai_ask_sessions%ROWTYPE; turns jsonb;
BEGIN
  SELECT * INTO s FROM public.ai_ask_sessions WHERE id = p_id;
  IF s.id IS NULL OR s.user_id <> a OR s.expires_at <= now() THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such session.')); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('seq', t.seq, 'question', t.question, 'answer', t.answer, 'sources', t.sources, 'created_at', t.created_at) ORDER BY t.seq), '[]'::jsonb)
    INTO turns FROM public.ai_ask_turns t WHERE t.session_id = s.id;
  RETURN jsonb_build_object('id', s.id, 'title', s.title, 'created_at', s.created_at, 'updated_at', s.updated_at, 'expires_at', s.expires_at, 'state', s.state, 'turns', turns);
END $$;

-- Delete mine (one click, no reason; personal working data, like a draft). The turns go with it (CASCADE).
CREATE OR REPLACE FUNCTION public.ai_ask_session_delete(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.ai_ask_sessions%ROWTYPE;
BEGIN
  -- grant-gate: signed-in actor plus the owner check below; only the caller's own session can be deleted, and deletion
  -- stays available while the feature or the emergency stop is on (privacy: the owner can always erase working memory).
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.ai_ask_sessions WHERE id = p_id;
  IF s.id IS NULL OR s.user_id <> a THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such session.')); END IF;
  DELETE FROM public.ai_ask_sessions WHERE id = s.id;
  PERFORM public.log_audit_write('ai_ask_session_delete', 'ai_ask_session', s.id::text, jsonb_build_object('title', s.title), NULL, '');
END $$;


-- Rename mine: the owner gives the session a working title (1..120 chars, audited; a stranger reads as not found).
CREATE OR REPLACE FUNCTION public.ai_ask_session_rename(p_id uuid, p_title text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate(); s public.ai_ask_sessions%ROWTYPE;
BEGIN
  -- grant-gate: ai_ask_memory_gate() in the DECLARE above, plus the owner check below; only the caller's own live session is renamed.
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wfe_err1('/title', 'invalid', 'The session title is 1..120 characters.');
  END IF;
  SELECT * INTO s FROM public.ai_ask_sessions WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL OR s.user_id <> a OR s.expires_at <= now() THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such session.')); END IF;
  UPDATE public.ai_ask_sessions SET title = btrim(p_title), updated_at = clock_timestamp() WHERE id = s.id RETURNING * INTO s;
  PERFORM public.log_audit_write('ai_ask_session_rename', 'ai_ask_session', s.id::text, NULL, jsonb_build_object('title', s.title), '');
  RETURN jsonb_build_object('id', s.id, 'title', s.title, 'created_at', s.created_at, 'updated_at', s.updated_at, 'expires_at', s.expires_at, 'state', s.state);
END $$;

-- Append one turn (the API calls this inside the ask flow, after the model answered). Refreshes the 24-hour expiry; the first turn names the session.
CREATE OR REPLACE FUNCTION public.ai_ask_turn_append(p_session_id uuid, p_question text, p_answer text, p_sources jsonb, p_call_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate(); s public.ai_ask_sessions%ROWTYPE; v_seq integer; mem jsonb := coalesce(public.ai_cfg() -> 'memory', '{}'::jsonb);
BEGIN
  -- grant-gate: ai_ask_memory_gate() in the DECLARE above, plus the owner check below; a turn lands only on the caller's own live session.
  SELECT * INTO s FROM public.ai_ask_sessions WHERE id = p_session_id FOR UPDATE;
  IF s.id IS NULL OR s.user_id <> a OR s.expires_at <= now() THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such session.')); END IF;
  IF p_question IS NULL OR char_length(btrim(p_question)) NOT BETWEEN 1 AND 2000 THEN
    PERFORM public.wfe_err1('/question', 'invalid', 'The question is 1..2000 characters.');
  END IF;
  IF p_answer IS NULL OR char_length(p_answer) > 20000 THEN
    PERFORM public.wfe_err1('/answer', 'invalid', 'The answer is at most 20000 characters.');
  END IF;
  v_seq := (SELECT coalesce(max(t.seq), 0) + 1 FROM public.ai_ask_turns t WHERE t.session_id = s.id);
  IF v_seq > coalesce((mem ->> 'max_turns')::int, 50) THEN PERFORM public.wfe_err1('/turns', 'too_many', 'A session holds at most the configured turns; start a new session.'); END IF;
  INSERT INTO public.ai_ask_turns (session_id, seq, question, answer, sources, call_id)
  VALUES (s.id, v_seq, left(p_question, 2000), left(p_answer, 20000), coalesce(p_sources, '[]'::jsonb), p_call_id);
  UPDATE public.ai_ask_sessions SET updated_at = clock_timestamp(),
    expires_at = now() + make_interval(hours => coalesce((mem ->> 'session_ttl_hours')::int, 24)),
    title = CASE WHEN title = '' THEN left(p_question, 120) ELSE title END,
    state = state || jsonb_build_object('turn_count', v_seq, 'last_question', left(p_question, 500), 'last_sources', coalesce(p_sources, '[]'::jsonb), 'updated_at', clock_timestamp())
  WHERE id = s.id;
  RETURN v_seq;
END $$;

-- Merge validated dialogue state (context envelope, clarification answer) into the caller's own live session.
-- The API validates and re-reads the context as the caller first; this door only enforces owner + liveness and
-- keeps the state visible on every session read (ASK-02: one shared state, INT-04).
CREATE OR REPLACE FUNCTION public.ai_ask_session_state_set(p_id uuid, p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate(); s public.ai_ask_sessions%ROWTYPE;
BEGIN
  -- grant-gate: ai_ask_memory_gate() in the DECLARE above, plus the owner check below.
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR pg_column_size(p_patch) > 16384 THEN
    PERFORM public.wfe_err1('/state', 'invalid', 'The dialogue state patch is a small object.');
  END IF;
  SELECT * INTO s FROM public.ai_ask_sessions WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL OR s.user_id <> a OR s.expires_at <= now() THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such session.')); END IF;
  UPDATE public.ai_ask_sessions SET state = state || p_patch, updated_at = clock_timestamp() WHERE id = s.id RETURNING state INTO s.state;
  RETURN s.state;
END $$;

-- Convert an answer into a PROPOSED task / report / decision (ASK-05): a proposal row inside the session state,
-- audited, never executed here. Creating the real task/report or taking the decision stays with its own domain
-- door, its own permission and its own approval; this door cannot widen the caller's rights.
CREATE OR REPLACE FUNCTION public.ai_ask_proposal_add(p_id uuid, p_kind text, p_title text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_ask_memory_gate(); s public.ai_ask_sessions%ROWTYPE; prop jsonb;
BEGIN
  -- grant-gate: ai_ask_memory_gate() in the DECLARE above, plus the owner check below.
  IF p_kind NOT IN ('task', 'report', 'decision') THEN
    PERFORM public.wfe_err1('/kind', 'invalid', 'A proposal kind is task, report or decision.');
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 300 THEN
    PERFORM public.wfe_err1('/title', 'invalid', 'The proposal title is 1..300 characters.');
  END IF;
  SELECT * INTO s FROM public.ai_ask_sessions WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL OR s.user_id <> a OR s.expires_at <= now() THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such session.')); END IF;
  IF jsonb_array_length(coalesce(s.state -> 'proposals', '[]'::jsonb)) >= 50 THEN
    PERFORM public.wfe_err1('/proposals', 'too_many', 'A session holds at most 50 proposals; start a new session.');
  END IF;
  prop := jsonb_build_object('id', gen_random_uuid(), 'kind', p_kind, 'title', btrim(p_title),
    'note', left(coalesce(p_note, ''), 2000), 'status', 'proposed', 'created_at', clock_timestamp(),
    'source_turn_count', coalesce((s.state ->> 'turn_count')::int, 0),
    'source_citations', coalesce(s.state -> 'last_sources', '[]'::jsonb),
    'context', coalesce(s.state -> 'context', '{}'::jsonb));
  UPDATE public.ai_ask_sessions
    SET state = jsonb_set(state, '{proposals}', coalesce(state -> 'proposals', '[]'::jsonb) || jsonb_build_array(prop)),
        updated_at = clock_timestamp()
    WHERE id = s.id;
  PERFORM public.log_audit_write('ai_ask_proposal_create', 'ai_ask_session', s.id::text, NULL, prop, '');
  RETURN prop;
END $$;

-- The daily sweep (1662 pattern): delete the expired sessions, the turns go with them. Runs as the definer inside the named signed job.
CREATE OR REPLACE FUNCTION public.ai_ask_memory_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ai_ask_memory' THEN RAISE EXCEPTION 'not the ai_ask_memory job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job
  DELETE FROM public.ai_ask_sessions WHERE expires_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

COMMENT ON FUNCTION public.ai_ask_memory_tick() IS '9734: the daily sweep of expired ask sessions (ai_ask_sessions older than their 24-hour expiry; turns cascade). Called by the one scheduler loop (registry code ai_ask_memory).';

-- The feature switch joins the AI configuration (9588 pattern). Rebuilt from the live text of 9588 with the ask_memory
-- lines added and the retention_days field of 1661/1662 restored: the 9588 rebuild had silently dropped it from the
-- default, the known-keys list and the error text (the stored value was never lost; it could not be changed any more).
CREATE OR REPLACE FUNCTION public.ai_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"access": "off", "provider": "local", "providers": {"local": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}, "external": {"endpoint_url": "", "models": [], "default_model": "", "timeout_ms": 30000}}, "external_allowed": false, "fallback": true, "features": {"draft_text": false, "summarize": false, "nl_search": false, "data_quality": false, "doc_reading": false, "ask": false, "ask_memory": false}, "per_user_daily": 30, "global_daily": 2000, "keep_text": false, "redact": [], "retention_days": 365, "memory": {"session_ttl_hours": 24, "max_turns": 50, "max_sessions": 20, "context_turns": 10, "context_chars": 6000, "emergency_stop": false, "context_max_selection": 100, "clarification_enabled": true, "proposals_enabled": true}}'::jsonb;
BEGIN
  -- reader gate (tighten-only): a signed-in user (actor) or any signed job context; no anonymous caller reads the AI configuration.
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'ai config requires a session or a job' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'ai.config';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_ai_config(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; known text[] := ARRAY['access','provider','providers','external_allowed','fallback','features','per_user_daily','global_daily','keep_text','redact','retention_days','memory'];
        feats text[] := ARRAY['draft_text','summarize','nl_search','data_quality','doc_reading','ask','ask_memory']; prov text; p jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('ai', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x <> ALL (known))
     OR jsonb_typeof(p_body -> 'access') <> 'string' OR (p_body ->> 'access') NOT IN ('off', 'read', 'read_write')
     OR jsonb_typeof(p_body -> 'provider') <> 'string' OR (p_body ->> 'provider') NOT IN ('local', 'external')
     OR jsonb_typeof(p_body -> 'providers') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'providers') x WHERE x NOT IN ('local', 'external'))
     OR jsonb_typeof(p_body -> 'providers' -> 'local') IS NULL OR jsonb_typeof(p_body -> 'providers' -> 'external') IS NULL
     OR jsonb_typeof(p_body -> 'external_allowed') <> 'boolean'
     OR jsonb_typeof(p_body -> 'fallback') <> 'boolean'
     OR jsonb_typeof(p_body -> 'features') <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'features') x WHERE x <> ALL (feats))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'features') e WHERE jsonb_typeof(e.value) <> 'boolean')
     OR jsonb_typeof(p_body -> 'per_user_daily') <> 'number' OR (p_body ->> 'per_user_daily')::int NOT BETWEEN 1 AND 1000
     OR jsonb_typeof(p_body -> 'global_daily') <> 'number' OR (p_body ->> 'global_daily')::int NOT BETWEEN 1 AND 100000
     OR jsonb_typeof(p_body -> 'keep_text') <> 'boolean'
     OR jsonb_typeof(p_body -> 'redact') <> 'array' OR jsonb_array_length(p_body -> 'redact') > 50
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'redact') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 100)
     OR jsonb_typeof(p_body -> 'retention_days') <> 'number' OR (p_body ->> 'retention_days')::int NOT BETWEEN 7 AND 3650 THEN
    PERFORM public.wfe_err1('/config', 'invalid', 'The AI configuration is {access off|read|read_write, provider local|external, providers {local, external} each {endpoint_url (http(s) URL or empty), models (at most 20 names), default_model (empty or one of models), timeout_ms 3000..120000}, external_allowed, fallback, features {draft_text, summarize, nl_search, data_quality, doc_reading, ask, ask_memory}, per_user_daily 1..1000, global_daily 1..100000, keep_text, redact (at most 50 short texts), retention_days 7..3650}.');
  END IF;
  FOREACH prov IN ARRAY ARRAY['local', 'external'] LOOP
    p := p_body -> 'providers' -> prov;
    IF jsonb_typeof(p) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(p) x WHERE x NOT IN ('endpoint_url', 'models', 'default_model', 'timeout_ms'))
       OR jsonb_typeof(p -> 'endpoint_url') <> 'string' OR char_length(p ->> 'endpoint_url') > 200
       OR ((p ->> 'endpoint_url') <> '' AND (p ->> 'endpoint_url') !~ '^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$')
       OR (prov = 'external' AND (p ->> 'endpoint_url') <> '' AND (p ->> 'endpoint_url') NOT LIKE 'https://%')
       OR jsonb_typeof(p -> 'models') <> 'array' OR jsonb_array_length(p -> 'models') > 20
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'models') e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') NOT BETWEEN 1 AND 120)
       OR jsonb_typeof(p -> 'default_model') <> 'string'
       OR ((p ->> 'default_model') <> '' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'models') mm WHERE mm = p ->> 'default_model'))
       OR jsonb_typeof(p -> 'timeout_ms') <> 'number' OR (p ->> 'timeout_ms')::int NOT BETWEEN 3000 AND 120000 OR (p ->> 'timeout_ms')::int <> (p ->> 'timeout_ms')::numeric THEN
      PERFORM public.wfe_err1(concat('/providers/', prov), 'invalid', 'A provider is {endpoint_url (http(s) URL or empty; external needs https), models (at most 20 names of 1..120 chars), default_model (empty or one of models), timeout_ms 3000..120000}.');
    END IF;
  END LOOP;
  -- Memory settings (optional for older saves; ai_cfg() fills the defaults): bounded caps and the emergency stop.
  IF p_body ? 'memory' AND (jsonb_typeof(p_body -> 'memory') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'memory') x WHERE x NOT IN ('session_ttl_hours','max_turns','max_sessions','context_turns','context_chars','emergency_stop','context_max_selection','clarification_enabled','proposals_enabled'))
     OR coalesce((p_body -> 'memory' ->> 'session_ttl_hours')::int, 24) NOT BETWEEN 1 AND 720
     OR coalesce((p_body -> 'memory' ->> 'max_turns')::int, 50) NOT BETWEEN 1 AND 50
     OR coalesce((p_body -> 'memory' ->> 'max_sessions')::int, 20) NOT BETWEEN 1 AND 100
     OR coalesce((p_body -> 'memory' ->> 'context_turns')::int, 10) NOT BETWEEN 0 AND 50
     OR coalesce((p_body -> 'memory' ->> 'context_chars')::int, 6000) NOT BETWEEN 0 AND 60000
     OR coalesce((p_body -> 'memory' ->> 'context_max_selection')::int, 100) NOT BETWEEN 0 AND 500
     OR coalesce(jsonb_typeof(p_body -> 'memory' -> 'clarification_enabled'), 'boolean') <> 'boolean'
     OR coalesce(jsonb_typeof(p_body -> 'memory' -> 'proposals_enabled'), 'boolean') <> 'boolean'
     OR coalesce(jsonb_typeof(p_body -> 'memory' -> 'emergency_stop'), 'boolean') <> 'boolean') THEN
    PERFORM public.wfe_err1('/memory', 'invalid', 'Memory settings are {session_ttl_hours 1..720, max_turns 1..50, max_sessions 1..100, context_turns 0..50, context_chars 0..60000, emergency_stop boolean, context_max_selection 0..500, clarification_enabled boolean, proposals_enabled boolean}.');
  END IF;
  -- The dependency (refuse, never a silent cascade): ask_memory needs ask, in the same save.
  IF coalesce((p_body -> 'features' ->> 'ask_memory')::boolean, false) AND NOT coalesce((p_body -> 'features' ->> 'ask')::boolean, false) THEN
    PERFORM public.wfe_err1('/features/ask_memory', 'invalid', 'Ask memory needs the ask feature: switch ask on with it, or switch ask_memory off.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  cur := public.ai_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('ai.config') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur - 'memory') = (p_body - 'memory') AND (NOT (p_body ? 'memory') OR (cur -> 'memory') = (p_body -> 'memory')) THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the AI configuration.')); END IF; -- memory defaults filled by ai_cfg() do not defeat the same-values refusal
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ai.config';
  res := public.ai_state();
  PERFORM public.log_audit_write('ai_config_update', 'setting', 'ai.config', cur, public.ai_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- Data reset coverage (0152): a session is personal working memory, wiped with the notifications part like the inbox; KEEP does not apply.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text; anchor text := '(''notifications'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_ask_sessions''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the notifications delete anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''ai_ask_turns'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''), (''ai_ask_sessions'', ''delete'', ''notifications'', ''ARRAY[''''notifications'''']''),');
    EXECUTE def;
  END IF;
END $$;

-- data_reset_core has two overloads; only the one with the table list carries the delete order (9120 pattern). The turns go
-- first, then the sessions (children first, though the cascade would take them), next to the other transient working data.
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''ai_ask_sessions''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''ai_ask_turns'', ''ai_ask_sessions'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('ai_ask_memory', 'Ask memory session sweep', 'مسح جلسات المحادثة المنتهية للسؤال الحر', 'daily')
ON CONFLICT (code) DO NOTHING;

-- Ownership and grants (9157 pattern): the definer owns and holds everything; the reset role reads and deletes; the app
-- role holds nothing on the tables and reaches the rows only through the doors.
ALTER TABLE public.ai_ask_sessions OWNER TO pmis_definer;
ALTER TABLE public.ai_ask_turns OWNER TO pmis_definer;
REVOKE ALL ON public.ai_ask_sessions FROM PUBLIC;
REVOKE ALL ON public.ai_ask_turns FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_ask_sessions, public.ai_ask_turns TO pmis_definer;
GRANT SELECT, DELETE ON public.ai_ask_sessions, public.ai_ask_turns TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_ask_memory_gate()', 'ai_ask_session_create()', 'ai_ask_session_list()', 'ai_ask_session_get(uuid)', 'ai_ask_session_delete(uuid)', 'ai_ask_session_rename(uuid, text)', 'ai_ask_turn_append(uuid, text, text, jsonb, uuid)', 'ai_ask_session_state_set(uuid, jsonb)', 'ai_ask_proposal_add(uuid, text, text, text)', 'ai_ask_memory_tick()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.ai_ask_session_create(), public.ai_ask_session_list(), public.ai_ask_session_get(uuid), public.ai_ask_session_delete(uuid), public.ai_ask_session_rename(uuid, text), public.ai_ask_turn_append(uuid, text, text, jsonb, uuid), public.ai_ask_session_state_set(uuid, jsonb), public.ai_ask_proposal_add(uuid, text, text, text), public.ai_ask_memory_tick() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.ai_cfg(), public.admin_set_ai_config(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION public.ai_ask_memory_gate() FROM pmis_app;
  END IF;
  -- Dual REVOKE (the #586 security ruling): the sham_* roles are created by a later migration on existing databases, so guard separately.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON FUNCTION public.ai_ask_memory_gate() FROM sham_app;
  END IF;
END $$;

REVOKE ALL ON public.ai_ask_sessions, public.ai_ask_turns FROM sham_app, pmis_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_ask_memory_applied', 'workflow', NULL,
        jsonb_build_object('feature', 'ask_memory', 'setting', 'ai.config',
          'note', 'Ask sessions: short multi-turn memory for the free-form ask. ai_ask_sessions and ai_ask_turns are door tables (RLS forced, definer-only policy, no app grant); the feature switch joins ai.config off by default; retention_days of 1662 restored to ai_cfg and admin_set_ai_config; the daily ai_ask_memory sweep deletes expired sessions; both tables wiped on data reset.'),
        'Ask memory (migration 9734): short multi-turn sessions for the free-form ask (ITEM-ASK-MEMORY). Off by default.');

-- Settings registry (9639 pattern): ai.reader declared once so completeness stays empty and an admin sees it in one place.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('ai.reader', 'ai', 'object', '{"max_records": 20}'::jsonb, 'admin_set_ai_reader', '/settings/ai/config', 'AI record reader per-call record cap (migration 9587). Default 20 records per call.', 'ai reader settings (9587): declared with its seed default', now(), ARRAY['global'], '{"required_keys":["max_records"]}'::jsonb, '{"control":"json","section":"ai/config","label_en":"AI reader record cap","label_ar":"حد سجلات قارئ الذكاء الاصطناعي","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/ai/config","en":"AI settings screen","ar":"شاشة إعدادات الذكاء الاصطناعي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
