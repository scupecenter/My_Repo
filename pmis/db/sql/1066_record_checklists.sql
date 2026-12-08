-- 1066 (UX-6 step 1): the checklist of #812 (task_checklist_items, 0887) works inside any record, with a roll-up %. ONE mechanism, no second table:
--   * task_checklist_items gets entity_kind (task, snag, register_record) and entity_id (backfilled from task_id, kept in step for task rows by a trigger), a weight
--     (1 to 100, default 1) and is_global. task_id and region_id may be empty for the other kinds. Nothing is dropped or renamed; the task doors of 0887 keep working.
--   * Generic doors checklist_add / checklist_set / checklist_remove / checklist_can_edit / checklist_rollup. NO permission rule of its own: the right to read, add, tick
--     and remove is the right that already reads and edits the parent record (task and snag: the sites view and edit right of the region, as 0887; register record: the
--     view and edit right of the register's module in the record's region). A new select policy covers the other kinds with the same region read check.
--   * Roll-up: done / total of the items, or the sum of the weights of the done items over the sum of all weights when the kind is listed in the Settings section
--     `checklists.weighted_kinds` (Settings > Screens). Derived, never typed. Register records are attached to the logical record, so the items survive new versions.
-- Additive; SAFE TO REPEAT. The table is already in the data reset plan (0887). Mirror: db/sql/1066_record_checklists.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.task_checklist_items ALTER COLUMN task_id DROP NOT NULL;
ALTER TABLE public.task_checklist_items ALTER COLUMN region_id DROP NOT NULL;
ALTER TABLE public.task_checklist_items ADD COLUMN IF NOT EXISTS entity_kind text NOT NULL DEFAULT 'task';
ALTER TABLE public.task_checklist_items ADD COLUMN IF NOT EXISTS entity_id uuid;
ALTER TABLE public.task_checklist_items ADD COLUMN IF NOT EXISTS is_global boolean NOT NULL DEFAULT false;
ALTER TABLE public.task_checklist_items ADD COLUMN IF NOT EXISTS weight smallint NOT NULL DEFAULT 1;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_checklist_items_kind_chk') THEN
    ALTER TABLE public.task_checklist_items ADD CONSTRAINT task_checklist_items_kind_chk CHECK (entity_kind IN ('task', 'snag', 'register_record'));
    ALTER TABLE public.task_checklist_items ADD CONSTRAINT task_checklist_items_weight_chk CHECK (weight BETWEEN 1 AND 100);
    ALTER TABLE public.task_checklist_items ADD CONSTRAINT task_checklist_items_task_chk CHECK (entity_kind <> 'task' OR task_id IS NOT NULL);
  END IF;
END $$;
UPDATE public.task_checklist_items SET entity_id = task_id WHERE entity_id IS NULL AND task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS task_checklist_items_entity ON public.task_checklist_items (entity_kind, entity_id, position);

CREATE OR REPLACE FUNCTION public.checklist_entity_fill() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.entity_kind = 'task' AND NEW.entity_id IS NULL THEN NEW.entity_id := NEW.task_id; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_checklist_entity ON public.task_checklist_items;
CREATE TRIGGER a_checklist_entity BEFORE INSERT ON public.task_checklist_items FOR EACH ROW EXECUTE FUNCTION public.checklist_entity_fill();

DROP POLICY IF EXISTS rls_select_entity ON public.task_checklist_items;
CREATE POLICY rls_select_entity ON public.task_checklist_items FOR SELECT USING (entity_kind <> 'task' AND app_region_read(is_global, region_id));

-- The parent of a checklist, checked for the caller with the rights that already read and edit it. Unknown or out of the read scope is not_found; a write also needs the edit right.
CREATE OR REPLACE FUNCTION public.checklist_parent(p_kind text, p_id uuid, p_write boolean, OUT o_region integer, OUT o_global boolean) RETURNS record
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; module text; rr public.register_records%ROWTYPE; rid int; glob boolean := false;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'task' THEN
    SELECT region_id INTO rid FROM public.task_instances WHERE id = p_id; module := 'sites';
  ELSIF p_kind = 'snag' THEN
    SELECT region_id INTO rid FROM public.snags WHERE id = p_id; module := 'sites';
  ELSIF p_kind = 'register_record' THEN
    SELECT * INTO rr FROM public.register_records WHERE entity_id = p_id ORDER BY version_no DESC LIMIT 1;
    IF FOUND THEN
      rid := rr.region_id; glob := rr.is_global;
      SELECT d.module_key INTO module FROM public.register_definitions d WHERE d.register_key = rr.register_key;
    END IF;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A checklist belongs to a task, a snag or a register record.'));
  END IF;
  IF module IS NULL OR (rid IS NULL AND NOT glob) THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions(module, 'view');
  IF regs IS NOT NULL AND NOT (glob OR rid = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions(module, 'edit');
    IF regs IS NOT NULL AND NOT (glob OR rid = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  END IF;
  o_region := rid; o_global := glob;
END $$;

CREATE OR REPLACE FUNCTION public.checklist_can_edit(p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'checklist_can_edit: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.checklist_parent(p_kind, p_id, true);
  RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RAISE;
WHEN OTHERS THEN
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.checklist_add(p_kind text, p_id uuid, p_label text, p_weight integer DEFAULT 1) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE par record; lbl text := btrim(coalesce(p_label, '')); n int; nid uuid; w int := coalesce(p_weight, 1);
BEGIN
  SELECT * INTO par FROM public.checklist_parent(p_kind, p_id, true);
  IF length(lbl) < 1 OR length(lbl) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/label', 'code', 'invalid_length', 'message', 'Write the item in 1 to 200 characters.'))));
  END IF;
  IF w < 1 OR w > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/weight', 'code', 'out_of_range', 'message', 'A weight from 1 to 100.'))));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_kind || ':' || p_id::text, 0));
  SELECT count(*) INTO n FROM public.task_checklist_items WHERE entity_kind = p_kind AND entity_id = p_id;
  IF n >= 50 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A record has at most 50 checklist items.')); END IF;
  INSERT INTO public.task_checklist_items (task_id, entity_kind, entity_id, region_id, is_global, position, label, weight, created_by)
    VALUES (CASE WHEN p_kind = 'task' THEN p_id END, p_kind, p_id, par.o_region, par.o_global, n, lbl, w, public.app_actor()) RETURNING id INTO nid;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION public.checklist_set(p_item uuid, p_done boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.task_checklist_items%ROWTYPE;
BEGIN
  SELECT * INTO i FROM public.task_checklist_items WHERE id = p_item;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.checklist_parent(i.entity_kind, i.entity_id, true);
  UPDATE public.task_checklist_items
     SET done = coalesce(p_done, false), done_by = CASE WHEN coalesce(p_done, false) THEN public.app_actor() ELSE NULL END, done_at = CASE WHEN coalesce(p_done, false) THEN now() ELSE NULL END
   WHERE id = p_item;
END $$;

CREATE OR REPLACE FUNCTION public.checklist_remove(p_item uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.task_checklist_items%ROWTYPE;
BEGIN
  SELECT * INTO i FROM public.task_checklist_items WHERE id = p_item;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.checklist_parent(i.entity_kind, i.entity_id, true);
  DELETE FROM public.task_checklist_items WHERE id = p_item;
  UPDATE public.task_checklist_items x SET position = r.rn - 1
    FROM (SELECT id, row_number() OVER (ORDER BY position, created_at) AS rn FROM public.task_checklist_items WHERE entity_kind = i.entity_kind AND entity_id = i.entity_id) r
   WHERE x.id = r.id AND x.position <> r.rn - 1;
END $$;

-- The roll-up of one record: done and total items, the percent, and whether the kind uses weights (Settings > Screens, section checklists).
CREATE OR REPLACE FUNCTION public.checklist_rollup(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE weighted boolean; d int; t int; wd numeric; wt numeric;
BEGIN
  PERFORM public.checklist_parent(p_kind, p_id, false);
  weighted := coalesce((public.ui_features_json() -> 'sections' -> 'checklists' -> 'weighted_kinds') ? p_kind, false);
  SELECT count(*) FILTER (WHERE done), count(*), coalesce(sum(weight) FILTER (WHERE done), 0), coalesce(sum(weight), 0)
    INTO d, t, wd, wt FROM public.task_checklist_items WHERE entity_kind = p_kind AND entity_id = p_id;
  RETURN jsonb_build_object('done', d, 'total', t, 'weighted', weighted,
    'pct', CASE WHEN t = 0 THEN NULL WHEN weighted THEN round(100 * wd / wt, 1) ELSE round(100.0 * d / t, 1) END);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_checklist_items TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['checklist_entity_fill()', 'checklist_parent(text,uuid,boolean)', 'checklist_can_edit(text,uuid)', 'checklist_add(text,uuid,text,integer)', 'checklist_set(uuid,boolean)', 'checklist_remove(uuid)', 'checklist_rollup(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.checklist_can_edit(text, uuid), public.checklist_add(text, uuid, text, integer), public.checklist_set(uuid, boolean),
      public.checklist_remove(uuid), public.checklist_rollup(text, uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION public.checklist_parent(text, uuid, boolean) FROM pmis_app;
  END IF;
END $$;

-- Settings: ui.features gains the section checklists {weighted_kinds}: the record kinds whose roll-up uses the weights of the items. Only ui_features_seed() and
-- ui_features_validate(jsonb) are patched in place (idempotent, anchor checked).
DO $$
DECLARE src text; blk text := $blk$
  s := p_sections -> 'checklists';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/checklists', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('weighted_kinds') THEN errs := errs || public.reg_err_item('/sections/checklists/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s ? 'weighted_kinds' THEN
        IF jsonb_typeof(s -> 'weighted_kinds') IS DISTINCT FROM 'array' OR jsonb_array_length(s -> 'weighted_kinds') > 3 THEN
          errs := errs || public.reg_err_item('/sections/checklists/weighted_kinds', 'invalid', 'A list of record kinds: task, snag, register_record.');
        ELSE
          FOR el IN SELECT jsonb_array_elements(s -> 'weighted_kinds') LOOP
            IF jsonb_typeof(el) IS DISTINCT FROM 'string' OR (el #>> '{}') NOT IN ('task', 'snag', 'register_record') THEN
              errs := errs || public.reg_err_item('/sections/checklists/weighted_kinds', 'invalid', 'Each value is task, snag or register_record.');
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"checklists"' IN src) = 0 THEN
    IF src !~ '\}''::jsonb\s' THEN RAISE EXCEPTION 'ui_features_seed() has no JSON text to patch'; END IF;
    EXECUTE regexp_replace(src, '\}''::jsonb(\s)', ', "checklists": {"weighted_kinds": []}}''::jsonb\1');
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('checklists' IN src) = 0 THEN
    IF position(E'\n  RETURN errs;' IN src) = 0 OR src !~ '''data_hub''(, ''[a-z_]+'')*\)' THEN RAISE EXCEPTION 'ui_features_validate() has no spot to patch'; END IF;
    src := regexp_replace(src, '''data_hub''((, ''[a-z_]+'')*)\)', '''data_hub''\1, ''checklists'')');
    EXECUTE replace(src, E'\n  RETURN errs;', E'\n' || blk || '  RETURN errs;');
  END IF;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
