-- 0887_task_checklist (contract 0.15.887, N-067 part 2): a checklist on a task, with a tick for every item. Mirror: db/sql/887_task_checklist.sql (kept identical).
--
-- WHY. N-067 turns a list of items into a form template (web, no migration). A task also needs its own checklist that people tick on screen
-- instead of on paper, and that stays with the task. Nothing existing changes: a task with no items simply shows an empty list.
--
-- WHAT THIS ADDS (and nothing else):
--   1. task_checklist_items: one row per item of a task (label, position, done, who ticked and when). A task has at most 50 items.
--   2. task_checklist_add / task_checklist_set / task_checklist_remove: the only write doors, definer-owned like the rest of the engine.
--   3. No permission is widened and no existing policy changes. Reading follows the region read scope of the task (the same RLS check as the task delay periods);
--      writing needs the sites edit right in the region of the task (the right that edits the task). Items and ticks are light task state and are not audited,
--      like the reactions on a comment (0346).
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.task_checklist_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES public.task_instances (id) ON DELETE CASCADE,
  region_id   integer NOT NULL,
  position    integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  label       text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 200),
  done        boolean NOT NULL DEFAULT false,
  done_by     uuid REFERENCES public.users (id) ON DELETE SET NULL,
  done_at     timestamptz,
  created_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_checklist_items_task ON public.task_checklist_items (task_id, position);

ALTER TABLE public.task_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_checklist_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.task_checklist_items;
CREATE POLICY rls_select ON public.task_checklist_items FOR SELECT USING (app_region_read(false, region_id));

DROP TRIGGER IF EXISTS a_wf_backstop ON public.task_checklist_items;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.task_checklist_items FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The task of an item, checked for the caller: unknown or out of the read scope is not_found; a write also needs the sites edit right in its region.
CREATE OR REPLACE FUNCTION public.task_checklist_task(p_task uuid, p_write boolean) RETURNS public.task_instances
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('sites', 'edit');
    IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  END IF;
  RETURN t;
END $$;

CREATE OR REPLACE FUNCTION public.task_checklist_can_edit(p_task uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN false; END IF;
  regs := public.wf_actor_regions('sites', 'edit');
  RETURN regs IS NULL OR t.region_id = ANY (regs);
END $$;

CREATE OR REPLACE FUNCTION public.task_checklist_add(p_task uuid, p_label text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; lbl text := btrim(coalesce(p_label, '')); n int; nid uuid;
BEGIN
  t := public.task_checklist_task(p_task, true);
  IF length(lbl) < 1 OR length(lbl) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/label', 'code', 'invalid_length', 'message', 'Write the item in 1 to 200 characters.'))));
  END IF;
  PERFORM 1 FROM public.task_instances WHERE id = t.id FOR UPDATE;
  SELECT count(*) INTO n FROM public.task_checklist_items WHERE task_id = t.id;
  IF n >= 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A task has at most 50 checklist items.'));
  END IF;
  INSERT INTO public.task_checklist_items (task_id, region_id, position, label, created_by)
    VALUES (t.id, t.region_id, n, lbl, public.app_actor()) RETURNING id INTO nid;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.task_checklist_set(p_item uuid, p_done boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.task_checklist_items%ROWTYPE;
BEGIN
  SELECT * INTO i FROM public.task_checklist_items WHERE id = p_item;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.task_checklist_task(i.task_id, true);
  UPDATE public.task_checklist_items
     SET done = coalesce(p_done, false),
         done_by = CASE WHEN coalesce(p_done, false) THEN public.app_actor() ELSE NULL END,
         done_at = CASE WHEN coalesce(p_done, false) THEN now() ELSE NULL END
   WHERE id = p_item;
END $$;

CREATE OR REPLACE FUNCTION public.task_checklist_remove(p_item uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.task_checklist_items%ROWTYPE;
BEGIN
  SELECT * INTO i FROM public.task_checklist_items WHERE id = p_item;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.task_checklist_task(i.task_id, true);
  DELETE FROM public.task_checklist_items WHERE id = p_item;
  UPDATE public.task_checklist_items x SET position = r.rn - 1
    FROM (SELECT id, row_number() OVER (ORDER BY position, created_at) AS rn FROM public.task_checklist_items WHERE task_id = i.task_id) r
   WHERE x.id = r.id AND x.position <> r.rn - 1;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_checklist_items TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['task_checklist_task(uuid,boolean)', 'task_checklist_can_edit(uuid)', 'task_checklist_add(uuid,text)', 'task_checklist_set(uuid,boolean)', 'task_checklist_remove(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.task_checklist_can_edit(uuid), public.task_checklist_add(uuid, text), public.task_checklist_set(uuid, boolean), public.task_checklist_remove(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION public.task_checklist_task(uuid, boolean) FROM pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.task_checklist_items FROM pmis_app;
    GRANT SELECT ON public.task_checklist_items TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the items belong to the sites part and go with their task (ON DELETE CASCADE). data_reset_plan() and data_reset_core() are
-- accumulating functions: patch the stored text idempotently (0361 pattern), never redefine them from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''task_checklist_items''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''task_checklist_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''task_checklist_items''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''task_checklist_items'', ');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, DELETE ON public.task_checklist_items TO pmis_reset_owner;
