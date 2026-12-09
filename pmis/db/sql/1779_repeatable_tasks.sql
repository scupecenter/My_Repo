-- Repeatable task types inside one site (E9).
-- Mirror: apps/api/prisma/migrations/1779_repeatable_tasks/migration.sql (kept identical).
-- A task type (task definition) can be flagged `repeatable` in the workflow editor. A site then holds one
-- task for the type by default (instance 1) and, only for a repeatable type, further instances 2, 3, ...
-- Rules:
--  * task_instances.instance_no (default 1); the key is (site_id, task_def_id, instance_no).
--  * task_definitions.repeatable (default OFF). With it OFF nothing changes: every existing row is instance 1.
--  * Every lookup that meant "the task of this definition at this site" now reads instance 1, so the
--    workflow engine, SLA, gates, kanban, reports and imports behave exactly as before.
--  * task_add_instance(site, task definition, reason) adds instance n+1; it refuses a type that is not repeatable.
--  * Instances above 1 are listed as rows of their own and are driven by their own state; they do not
--    satisfy or block the predecessors of other tasks (the instance 1 does).
--  * No permission change: the add action uses the existing task_definitions.edit admin check and region ceiling.
BEGIN;

ALTER TABLE public.task_definitions ADD COLUMN IF NOT EXISTS repeatable boolean NOT NULL DEFAULT false;
ALTER TABLE public.task_instances ADD COLUMN IF NOT EXISTS instance_no integer NOT NULL DEFAULT 1;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_instances_instance_no_check') THEN
    ALTER TABLE public.task_instances ADD CONSTRAINT task_instances_instance_no_check CHECK (instance_no >= 1);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = 'task_instances_site_id_task_def_id_key' AND c.conrelid = 'public.task_instances'::regclass
             AND array_length(c.conkey, 1) = 2) THEN
    ALTER TABLE public.task_instances DROP CONSTRAINT task_instances_site_id_task_def_id_key;
    ALTER TABLE public.task_instances ADD CONSTRAINT task_instances_site_id_task_def_id_key UNIQUE (site_id, task_def_id, instance_no) DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END $$;

-- an instance above 1 only exists for a repeatable type
CREATE OR REPLACE FUNCTION public.task_instances_repeat_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.instance_no > 1 AND (TG_OP = 'INSERT' OR NEW.instance_no IS DISTINCT FROM OLD.instance_no)
     AND NOT EXISTS (SELECT 1 FROM public.task_definitions d WHERE d.id = NEW.task_def_id AND d.repeatable) THEN
    RAISE EXCEPTION 'this task type is not repeatable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS task_instances_repeat_guard ON public.task_instances;
CREATE TRIGGER task_instances_repeat_guard BEFORE INSERT OR UPDATE OF instance_no ON public.task_instances
  FOR EACH ROW EXECUTE FUNCTION public.task_instances_repeat_guard();

-- the editor flag (draft versions only, like the closing task)
CREATE OR REPLACE FUNCTION public.admin_wf_task_repeatable(p_version integer, p_etag integer, p_task text, p_repeatable boolean, p_reason text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $f$
DECLARE w public.workflow_definitions%ROWTYPE; t public.task_definitions%ROWTYPE;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF p_repeatable IS NULL THEN PERFORM public.wfe_err1('/repeatable', 'required', 'repeatable is true or false.'); END IF;
  w := public.wfe_lock(p_version, p_etag);
  IF w.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Repeatable is set in a draft version: copy the published version to a draft first.')); END IF;
  PERFORM public.wfe_freeze_guard();
  SELECT * INTO t FROM public.task_definitions WHERE workflow_id = w.id AND code = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist in this version.')); END IF;
  IF t.repeatable = p_repeatable THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.')); END IF;
  UPDATE public.task_definitions SET repeatable = p_repeatable, reason = btrim(p_reason), changed_by = public.app_actor() WHERE id = t.id;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_task_repeatable', 'task_definition', p_task, jsonb_build_object('version', w.version, 'repeatable', t.repeatable),
    jsonb_build_object('version', w.version, 'repeatable', p_repeatable), p_reason);
  RETURN public.wfe_version_json(w.id);
END $f$;

-- add instance n+1 of a repeatable task type on a site
CREATE OR REPLACE FUNCTION public.task_add_instance(p_site uuid, p_task uuid, p_reason text)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'pg_temp' AS $f$
DECLARE td public.task_definitions%ROWTYPE; s public.sites%ROWTYPE; lv integer; rf int[]; n integer; nid uuid; hold record;
BEGIN
  IF NOT public.app_actor_is_admin('task_definitions', 'edit') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering task_definitions.edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'a reason is required'; END IF;
  SELECT * INTO td FROM public.task_definitions WHERE id = p_task AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'task definition not found or inactive'; END IF;
  IF NOT td.repeatable THEN RAISE EXCEPTION 'this task type is not repeatable' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site FOR UPDATE;
  IF NOT FOUND OR NOT s.is_active THEN RAISE EXCEPTION 'site not found or inactive'; END IF;
  IF s.workflow_version_id IS DISTINCT FROM td.workflow_id THEN RAISE EXCEPTION 'the site does not use this workflow version'; END IF;
  rf := public.app_actor_region_filter('task_definitions', 'edit');
  IF rf IS NOT NULL AND NOT (s.region_id = ANY (rf)) THEN
    RAISE EXCEPTION 'the site is outside your delegated regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.site_id = p_site AND t.task_def_id = td.id AND t.instance_no = 1) THEN
    RAISE EXCEPTION 'the site has no task of this type yet';
  END IF;
  SELECT coalesce(td.approval_levels, st.approval_levels) INTO lv FROM public.stage_definitions st WHERE st.id = td.stage_id;
  SELECT coalesce(max(t.instance_no), 0) + 1 INTO n FROM public.task_instances t WHERE t.site_id = p_site AND t.task_def_id = td.id;
  INSERT INTO public.task_instances (site_id, region_id, task_def_id, instance_no, state, levels_required, sla_rule_id, updated_at)
  VALUES (s.id, s.region_id, td.id, n, 'locked', lv, public.sla_rule_for(td.id, s.delivery_scenario, s.region_id, current_date), now())
  RETURNING id INTO nid;
  -- released at once when everything before it is done and no gate holds it
  IF NOT EXISTS (SELECT 1 FROM public.task_predecessors p2 JOIN public.task_instances pi ON pi.site_id = p_site AND pi.task_def_id = p2.predecessor_id AND pi.instance_no = 1
                  WHERE p2.task_def_id = td.id AND pi.state NOT IN ('approved', 'na', 'skipped')) THEN
    SELECT * INTO hold FROM public.wf_gate_hold(nid);
    IF hold.gate_code IS NULL THEN PERFORM public.wf_open_locked(nid, 'repeat instance added'); END IF;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, reason, after, is_admin_override, actor_id, site_id, region_id)
  VALUES ('task_add_instance', 'task_instance', nid::text, p_reason, jsonb_build_object('task', td.code, 'instance_no', n, 'site_id', p_site), true, public.app_ctx_user(), p_site, s.region_id);
  RETURN nid;
END $f$;
REVOKE ALL ON FUNCTION public.task_add_instance(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_wf_task_repeatable(integer, integer, text, boolean, text) FROM PUBLIC;

-- Lookups of a task type at a site read instance 1.
-- The stored text of each existing function and view is patched in place (anchored, idempotent); a copy of an
-- old body is never written here. A patch is skipped when the text already carries it and raises when its anchor is missing.
CREATE FUNCTION pg_temp.patch_def(p_kind text, p_name text, p_pat text, p_rep text, p_literal boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE r record; def text; nd text; n int := 0; hit int := 0;
BEGIN
  IF p_kind = 'f' THEN
    FOR r IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_name LOOP
      n := n + 1;
      def := pg_get_functiondef(r.oid);
      IF p_literal THEN
        IF position(p_pat IN def) = 0 THEN
          IF position(p_rep IN def) > 0 THEN hit := hit + 1; END IF;
          CONTINUE;
        END IF;
        hit := hit + 1;
        nd := replace(def, p_pat, p_rep);
      ELSE
        IF def ~ 'instance_no' THEN hit := hit + 1; CONTINUE; END IF;
        nd := regexp_replace(def, p_pat, p_rep, 'g');
        IF nd = def THEN CONTINUE; END IF;
        hit := hit + 1;
      END IF;
      EXECUTE nd;
    END LOOP;
    IF n = 0 OR hit = 0 THEN RAISE EXCEPTION 'migration 1779: anchor not found in function %', p_name; END IF;
  ELSE
    def := pg_get_viewdef(('public.' || p_name)::regclass);
    IF def ~ 'instance_no' THEN RETURN; END IF;
    nd := regexp_replace(def, p_pat, p_rep, 'g');
    IF nd = def THEN RAISE EXCEPTION 'migration 1779: anchor not found in view %', p_name; END IF;
    EXECUTE 'CREATE OR REPLACE VIEW public.' || quote_ident(p_name) || ' AS ' || nd;
  END IF;
END $f$;

DO $m$ BEGIN
  PERFORM pg_temp.patch_def('f', 'admin_add_task_to_open_sites', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'admin_migrate_sites_to_workflow', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'admin_wf_task_insert', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'calc_release_gated', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'dash_build_facts', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'dash_build_items', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'dash_sec_closure', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'hgd_evidence', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'hms_apply_type_rules', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'hns_mark_site', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'hns_restore_dated', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'hns_restore_task', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'imp_stage_task_row', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'imp_submit_stream_rows', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'mina_restore_task', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'ms_evaluate', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'nmw_mark_site', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'nmw_restore_task', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'plan_freeze_report', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'site_data_gaps', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'site360_col_values', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'site360_date', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'site360_team_name', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'site_master_col_values', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'site_status_derive', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'stage_times_rows', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'swl_blocker', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'tpl_master_candidates', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'wf_apply_applicability_run', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'wf_milestone_auto_date', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
  PERFORM pg_temp.patch_def('f', 'wf_unlock_successors', $p$(\m(\w+)\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\2\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?|\m(\w+)\.task_def_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?\s+AND\s+\3\.site_id\s*=\s*[\w.:]+(?:\([^()]*\))?(?:::\w+)?)$p$, $p$\1 AND \2\3.instance_no = 1$p$);
END $m$;

-- site_merge_clashes: instances above 1 clash by their own number
DO $m$ BEGIN
  PERFORM pg_temp.patch_def('f', 'site_merge_clashes', 'k.task_def_id::text AS key',
    $p$(k.task_def_id::text || CASE WHEN k.instance_no > 1 THEN '/' || k.instance_no::text ELSE '' END) AS key$p$, true);
  PERFORM pg_temp.patch_def('f', 'site_merge_clashes', 'd.task_def_id = k.task_def_id AND d.site_id = p_dup',
    'd.task_def_id = k.task_def_id AND d.instance_no = k.instance_no AND d.site_id = p_dup', true);
END $m$;

-- the copied workflow draft and the two workflow JSON readers carry the repeatable flag
DO $m$ BEGIN
  PERFORM pg_temp.patch_def('f', 'admin_create_workflow_draft', 'default_external_party, is_active, reason, changed_by)',
    'default_external_party, is_active, repeatable, reason, changed_by)', true);
  PERFORM pg_temp.patch_def('f', 'admin_create_workflow_draft', 'd.is_active, p_reason, actor', 'd.is_active, d.repeatable, p_reason, actor', true);
  PERFORM pg_temp.patch_def('f', 'wf_task_definitions_json', $p$'is_active', td.is_active, 'version', td.version)$p$,
    $p$'is_active', td.is_active, 'repeatable', td.repeatable, 'version', td.version)$p$, true);
  PERFORM pg_temp.patch_def('f', 'wfe_version_json', $p$'is_milestone_task', td.is_milestone_task, 'has_documents'$p$,
    $p$'is_milestone_task', td.is_milestone_task, 'repeatable', td.repeatable, 'has_documents'$p$, true);
END $m$;

-- the two Site master views
DO $m$ BEGIN
  PERFORM pg_temp.patch_def('v', 'site_master_values', $p$(\(ti\.site_id = s\.id\) AND \(ti\.task_def_id = td\.id\))$p$, $p$\1 AND (ti.instance_no = 1)$p$);
  PERFORM pg_temp.patch_def('v', 'site_master_task_cells', $p$(\(ti\.site_id = s\.id\) AND \(ti\.task_def_id = td\.id\))$p$, $p$\1 AND (ti.instance_no = 1)$p$);
END $m$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.task_add_instance(uuid, uuid, text) OWNER TO pmis_definer;
    ALTER FUNCTION public.admin_wf_task_repeatable(integer, integer, text, boolean, text) OWNER TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.task_add_instance(uuid, uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_wf_task_repeatable(integer, integer, text, boolean, text) TO pmis_app;
  END IF;
END $$;

COMMIT;
