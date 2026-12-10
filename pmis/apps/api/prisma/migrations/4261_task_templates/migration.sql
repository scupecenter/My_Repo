-- 4261_task_templates (contract 0.15.4261, FT-21): reusable task templates — build a task, save it as a template, apply it to any task.
-- Mirror: apps/api/prisma/migrations/4261_task_templates/migration.sql (kept byte-identical).
--
-- Additive and personal. A template is a named snapshot of one workflow task: its entry values (description), the labels of its checklist items
-- (the tick state is not carried — a template is a fresh start) and its planned date. It is the caller's own: nobody else sees it. Applying it
-- only writes through the existing task write paths (PATCH /tasks/:id for the values and the planned date, POST /tasks/:id/checklist for the
-- items), so the normal edit rights, state and validation still decide; a template widens nothing. Hidden, never deleted.
--   1. task_templates: at most 30 active per person and task code, names unique per person and task code among the active ones; the snapshot at most 20 KB.
--   2. task_tpl_list(task_code), task_tpl_save(...), task_tpl_archive(id).
-- What a template does NOT carry (no such thing exists to snapshot): subtasks (there is no subtask entity — the checklist items are the task's
-- only decomposable unit), assignees (the holders live in the matrix cells of the task's level and region, not on the task), attachments
-- (document slots belong to the task's definition, not to the instance) and recurring settings (no recurring-task mechanism exists).

CREATE TABLE public.task_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  task_code   text NOT NULL CHECK (task_code ~ '^[A-Z0-9][A-Z0-9_-]{0,40}$'),
  name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  description jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(description) = 'object' AND pg_column_size(description) <= 20480),
  checklist   jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array' AND pg_column_size(checklist) <= 20480),
  planned_date date,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX task_templates_name_uq ON public.task_templates (user_id, task_code, lower(btrim(name))) WHERE is_active;

ALTER TABLE public.task_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.task_templates FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON public.task_templates FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION task_tpl_json(t public.task_templates) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', t.id, 'task_code', t.task_code, 'name', t.name, 'description', t.description, 'checklist', t.checklist,
    'planned_date', to_char(t.planned_date, 'YYYY-MM-DD'), 'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

CREATE OR REPLACE FUNCTION task_tpl_list(p_task_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  -- grant-gate: only the signed-in caller's own templates; app_actor() is checked here and sv_actor() raises without an actor.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'task templates: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.task_tpl_json(t) ORDER BY lower(t.name)) FROM public.task_templates t WHERE t.user_id = a AND t.is_active AND t.task_code = p_task_code), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION task_tpl_save(p_task_code text, p_name text, p_description jsonb, p_checklist jsonb, p_planned_date date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := btrim(coalesce(p_name, '')); t public.task_templates%ROWTYPE;
BEGIN
  -- grant-gate: only the signed-in caller's own templates; app_actor() is checked here and sv_actor() raises without an actor.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'task templates: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_task_code IS NULL OR p_task_code !~ '^[A-Z0-9][A-Z0-9_-]{0,40}$' THEN PERFORM public.sv_fail('validation_failed', 'Give the task code.'); END IF;
  IF n = '' OR char_length(n) > 60 THEN PERFORM public.sv_fail('validation_failed', 'A template name has 1 to 60 characters.'); END IF;
  IF p_description IS NULL OR jsonb_typeof(p_description) <> 'object' OR pg_column_size(p_description) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The description must be an object of at most 20 KB.'); END IF;
  IF p_checklist IS NULL OR jsonb_typeof(p_checklist) <> 'array' OR pg_column_size(p_checklist) > 20480 THEN PERFORM public.sv_fail('validation_failed', 'The checklist must be a list of at most 20 KB.'); END IF;
  IF (SELECT count(*) FROM public.task_templates x WHERE x.user_id = a AND x.is_active AND x.task_code = p_task_code) >= 30 THEN PERFORM public.sv_fail('validation_failed', 'At most 30 templates per task. Hide one you no longer use.'); END IF;
  IF EXISTS (SELECT 1 FROM public.task_templates x WHERE x.user_id = a AND x.is_active AND x.task_code = p_task_code AND lower(btrim(x.name)) = lower(n)) THEN PERFORM public.sv_fail('duplicate', 'You already have a template with this name.'); END IF;
  INSERT INTO public.task_templates (user_id, task_code, name, description, checklist, planned_date) VALUES (a, p_task_code, n, p_description, p_checklist, p_planned_date) RETURNING * INTO t;
  RETURN public.task_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION task_tpl_archive(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.task_templates%ROWTYPE;
BEGIN
  -- grant-gate: only the signed-in caller's own templates; app_actor() is checked here and sv_actor() raises without an actor.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'task templates: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.task_templates x SET is_active = false WHERE x.id = p_id AND x.user_id = a AND x.is_active RETURNING * INTO t;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  RETURN public.task_tpl_json(t);
END $$;

CREATE OR REPLACE FUNCTION task_tpl_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); t public.task_templates%ROWTYPE;
BEGIN
  -- grant-gate: only the signed-in caller's own templates; app_actor() is checked here and sv_actor() raises without an actor.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'task templates: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.task_templates WHERE id = p_id AND user_id = a AND is_active;
  IF t.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The template does not exist.'); END IF;
  RETURN public.task_tpl_json(t);
END $$;

-- Ownership and grants (0166 pattern)
DO $$
BEGIN
  ALTER TABLE task_templates OWNER TO pmis_definer;
  ALTER FUNCTION task_tpl_json(public.task_templates) OWNER TO pmis_definer;
  ALTER FUNCTION task_tpl_list(text) OWNER TO pmis_definer;
  ALTER FUNCTION task_tpl_save(text, text, jsonb, jsonb, date) OWNER TO pmis_definer;
  ALTER FUNCTION task_tpl_archive(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION task_tpl_get(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION task_tpl_json(public.task_templates), task_tpl_list(text), task_tpl_save(text, text, jsonb, jsonb, date), task_tpl_archive(uuid), task_tpl_get(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION task_tpl_json(public.task_templates), task_tpl_list(text), task_tpl_save(text, text, jsonb, jsonb, date), task_tpl_archive(uuid), task_tpl_get(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON task_templates TO pmis_app;
    GRANT EXECUTE ON FUNCTION task_tpl_list(text), task_tpl_save(text, text, jsonb, jsonb, date), task_tpl_archive(uuid), task_tpl_get(uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): personal data, KEPT with saved_views and the record templates. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''task_templates''' IN def) = 0 THEN
    IF position('''saved_views'', ''user_record_templates''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views'', ''user_record_templates''', '''saved_views'', ''user_record_templates'', ''task_templates''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.task_templates TO pmis_reset_owner;
