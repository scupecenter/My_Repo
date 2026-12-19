-- ---------------------------------------------------------------------------------------------------------------------
-- 9589_ai_saved_answers: save an AI answer as a report, audited, written as the user (BUILD-AI-01 lane E).
-- Mirror: db/sql/9589_ai_saved_answers.sql (kept identical to prisma/migrations/9589_ai_saved_answers/migration.sql). Stacked on 1661 and 9588.
-- One table, ai_saved_answers: the answer a person chose to keep (title, question, answer text, the records it cited). It is owned by
-- the person who saved it and is read, listed, exported and deleted only by that person, through the four doors below. Every door
-- runs as the signed-in caller (app_actor), needs the ai view right and a mode that is read_write (the existing AI write mode, off
-- by default; nothing else switches it on), and writes an audit row (ai_answer_save / ai_answer_delete: who, what, which records).
-- No new permission key, role or setting. The table is definer-only: no app role has any privilege on it.
-- Data reset: KEEP, like ai_calls (the AI audit) and the other per-person saved items; a reset of project data does not delete a report a person saved.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS ai_saved_answers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  question    text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 2000),
  answer      text NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 50000),
  sources     jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sources) = 'array' AND jsonb_array_length(sources) <= 200),
  ai_call_id  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_saved_answers_owner ON ai_saved_answers (owner_id, created_at DESC);

ALTER TABLE ai_saved_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_saved_answers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_saved_answers_definer ON ai_saved_answers;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY ai_saved_answers_definer ON ai_saved_answers FOR ALL TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true)';
  ELSE
    EXECUTE 'CREATE POLICY ai_saved_answers_definer ON ai_saved_answers FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON ai_saved_answers;
CREATE POLICY rls_seed_write ON ai_saved_answers FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- data reset (0152): KEEP. data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''ai_saved_answers''' IN def) = 0 THEN
    IF position('''ai_calls''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''ai_calls''', '''ai_calls'', ''ai_saved_answers''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.ai_saved_answers TO pmis_reset_owner;
  END IF;
  DECLARE app_roles text;
  BEGIN
    SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO app_roles FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
    IF app_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON ai_saved_answers FROM %s', app_roles);
    END IF;
  END;
END $$;
ALTER TABLE ai_saved_answers OWNER TO pmis_definer;
REVOKE ALL ON ai_saved_answers FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_saved_answers TO pmis_definer;

-- The gate every door shares: a signed-in person, the ai view right, a mode that is read_write. The right is the
-- assignment one (app_has_permission, as in ai_can_read 9592), not app_can(): app_can() counts a right only when held
-- for ALL regions, which would lock every region-scoped person out of saving their own answers.
CREATE OR REPLACE FUNCTION ai_answer_gate() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(a, 'ai', 'view') THEN RAISE EXCEPTION 'No right to use AI features.' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(public.ai_cfg() ->> 'access', 'off') <> 'read_write' THEN
    RAISE EXCEPTION 'AI write access is off.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN a;
END $$;

CREATE OR REPLACE FUNCTION ai_answer_json(r public.ai_saved_answers) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', r.id, 'title', r.title, 'question', r.question, 'answer', r.answer, 'sources', r.sources,
                            'ai_call_id', r.ai_call_id, 'created_at', r.created_at)
$$;

-- Save: the caller's own row. The record list in sources is what the API read as the caller before the call.
CREATE OR REPLACE FUNCTION ai_answer_save(p_title text, p_question text, p_answer text, p_sources jsonb, p_call_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_answer_gate(); r public.ai_saved_answers; s jsonb;
BEGIN
  IF public.app_actor() IS NULL OR a <> public.app_actor() THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_title IS NULL OR btrim(p_title) = '' OR char_length(p_title) > 200 THEN PERFORM public.wfe_err1('/title', 'invalid', 'One to 200 characters.'); END IF;
  IF p_question IS NULL OR btrim(p_question) = '' OR char_length(p_question) > 2000 THEN PERFORM public.wfe_err1('/question', 'invalid', 'One to 2000 characters.'); END IF;
  IF p_answer IS NULL OR btrim(p_answer) = '' OR char_length(p_answer) > 50000 THEN PERFORM public.wfe_err1('/answer', 'invalid', 'One to 50000 characters.'); END IF;
  IF p_sources IS NULL OR jsonb_typeof(p_sources) <> 'array' OR jsonb_array_length(p_sources) > 200 THEN PERFORM public.wfe_err1('/sources', 'invalid', 'A list of up to 200 records.'); END IF;
  FOR s IN SELECT * FROM jsonb_array_elements(p_sources) LOOP
    IF jsonb_typeof(s) <> 'object' OR jsonb_typeof(s -> 'entity') <> 'string' OR (s ->> 'entity') NOT IN ('register-record', 'task', 'document', 'company', 'warehouse-item')
       OR (s ->> 'id') !~ '^[0-9a-fA-F-]{36}$' OR jsonb_typeof(s -> 'display') <> 'string' THEN
      PERFORM public.wfe_err1('/sources', 'invalid', 'Each record needs entity, id and display.');
    END IF;
  END LOOP;
  INSERT INTO public.ai_saved_answers (owner_id, title, question, answer, sources, ai_call_id)
  VALUES (a, btrim(p_title), btrim(p_question), p_answer, p_sources, p_call_id) RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_answer_save', 'ai_saved_answer', r.id::text, NULL,
    jsonb_build_object('title', r.title, 'records', (SELECT coalesce(jsonb_agg(x ->> 'entity' || ':' || (x ->> 'id')), '[]'::jsonb) FROM jsonb_array_elements(r.sources) x), 'ai_call_id', r.ai_call_id),
    'AI answer saved by its owner');
  RETURN public.ai_answer_json(r);
END $$;

-- The caller's own saved answers, newest first.
CREATE OR REPLACE FUNCTION ai_answer_list(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_answer_gate(); lim integer := least(greatest(coalesce(p_limit, 50), 1), 200); off integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.ai_saved_answers WHERE owner_id = a),
    'items', (SELECT coalesce(jsonb_agg(public.ai_answer_json(q) ORDER BY q.created_at DESC, q.id), '[]'::jsonb)
              FROM (SELECT * FROM public.ai_saved_answers WHERE owner_id = a ORDER BY created_at DESC, id LIMIT lim OFFSET off) q));
END $$;

-- One of the caller's own saved answers; another person's id answers NULL, the same as an id that does not exist.
CREATE OR REPLACE FUNCTION ai_answer_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_answer_gate(); r public.ai_saved_answers;
BEGIN
  SELECT * INTO r FROM public.ai_saved_answers WHERE id = p_id AND owner_id = a;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN public.ai_answer_json(r);
END $$;

-- Delete one of the caller's own saved answers; true when a row went.
CREATE OR REPLACE FUNCTION ai_answer_delete(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.ai_answer_gate(); r public.ai_saved_answers;
BEGIN
  IF public.app_actor() IS NULL OR a <> public.app_actor() THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.ai_saved_answers WHERE id = p_id AND owner_id = a RETURNING * INTO r;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.log_audit_write('ai_answer_delete', 'ai_saved_answer', r.id::text, jsonb_build_object('title', r.title), NULL, 'AI answer deleted by its owner');
  RETURN true;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ai_answer_gate()', 'ai_answer_json(public.ai_saved_answers)', 'ai_answer_save(text,text,text,jsonb,uuid)', 'ai_answer_list(integer,integer)', 'ai_answer_get(uuid)', 'ai_answer_delete(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION ai_answer_save(text, text, text, jsonb, uuid), ai_answer_list(integer, integer), ai_answer_get(uuid), ai_answer_delete(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_saved_answers_applied', 'workflow', NULL,
        jsonb_build_object('table', 'ai_saved_answers', 'write', jsonb_build_array('ai_answer_save', 'ai_answer_delete'),
          'read', jsonb_build_array('ai_answer_list', 'ai_answer_get'), 'audit', jsonb_build_array('ai_answer_save', 'ai_answer_delete')),
        'AI saved answers (migration 9589): the table is definer-only; every door needs the ai view right and the read_write mode.');
